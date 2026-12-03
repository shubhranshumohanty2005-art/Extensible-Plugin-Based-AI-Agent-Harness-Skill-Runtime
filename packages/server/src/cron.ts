/**
 * Lightweight 5-field cron & IANA timezone scheduler helpers.
 * Uses built-in Intl.DateTimeFormat so DST and half-hour offsets (e.g. Asia/Kolkata) work without extra dependencies.
 */

export interface ParsedCronSchedule {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domWildcard: boolean;
  dowWildcard: boolean;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function isValidTimeZone(tz: string): boolean {
  if (!tz || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

function parseCronField(field: string, min: number, max: number, normalizeSeven = false): Set<number> {
  const out = new Set<number>();
  const parts = field.split(',');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) throw new Error(`Empty cron segment in "${field}"`);

    const [rangeRaw, stepRaw, extra] = part.split('/');
    if (!rangeRaw || extra !== undefined) {
      throw new Error(`Invalid cron step syntax "${part}"`);
    }
    const step = stepRaw !== undefined ? Number.parseInt(stepRaw, 10) : 1;
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`Invalid cron step "${stepRaw}"`);
    }

    let start: number;
    let end: number;
    if (rangeRaw === '*') {
      start = min;
      end = max;
    } else if (rangeRaw.includes('-')) {
      const [loRaw, hiRaw, extraDash] = rangeRaw.split('-');
      if (extraDash !== undefined) throw new Error(`Invalid cron range "${part}"`);
      start = Number.parseInt(loRaw ?? '', 10);
      end = Number.parseInt(hiRaw ?? '', 10);
    } else {
      start = Number.parseInt(rangeRaw ?? '', 10);
      end = stepRaw !== undefined ? max : start;
    }

    if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || end > max || start > end) {
      throw new Error(`Cron value out of range [${min}, ${max}] in "${part}"`);
    }

    for (let v = start; v <= end; v += step) {
      out.add(normalizeSeven && v === 7 ? 0 : v);
    }
  }
  return out;
}

export function parseCronExpression(expr: string): ParsedCronSchedule {
  const tokens = expr.trim().split(/\s+/);
  if (tokens.length !== 5) {
    throw new Error(`Expected 5 cron fields (min hour dom mon dow), got ${tokens.length}: "${expr}"`);
  }
  const [minF, hourF, domF, monF, dowF] = tokens as [string, string, string, string, string];
  return {
    minutes: parseCronField(minF, 0, 59),
    hours: parseCronField(hourF, 0, 23),
    daysOfMonth: parseCronField(domF, 1, 31),
    months: parseCronField(monF, 1, 12),
    daysOfWeek: parseCronField(dowF, 0, 7, true),
    domWildcard: domF === '*',
    dowWildcard: dowF === '*',
  };
}

export function isValidCronExpression(expr: string): boolean {
  try {
    parseCronExpression(expr);
    return true;
  } catch {
    return false;
  }
}

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dow: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function getZonedDateParts(epochMs: number, timeZone: string): ZonedDateParts {
  const parts = getFormatter(timeZone).formatToParts(new Date(epochMs));
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let dow = 0;

  for (const p of parts) {
    if (p.type === 'year') year = Number.parseInt(p.value, 10);
    else if (p.type === 'month') month = Number.parseInt(p.value, 10);
    else if (p.type === 'day') day = Number.parseInt(p.value, 10);
    else if (p.type === 'hour') {
      const h = Number.parseInt(p.value, 10);
      hour = h === 24 ? 0 : h;
    } else if (p.type === 'minute') minute = Number.parseInt(p.value, 10);
    else if (p.type === 'weekday') dow = WEEKDAY_MAP[p.value] ?? 0;
  }

  return { year, month, day, hour, minute, dow };
}

function matchesDay(schedule: ParsedCronSchedule, parts: ZonedDateParts): boolean {
  if (!schedule.months.has(parts.month)) return false;
  const domMatch = schedule.daysOfMonth.has(parts.day);
  const dowMatch = schedule.daysOfWeek.has(parts.dow);
  if (schedule.domWildcard && schedule.dowWildcard) return true;
  if (schedule.domWildcard) return dowMatch;
  if (schedule.dowWildcard) return domMatch;
  return domMatch || dowMatch;
}

export function computeNextCronRunMs(
  expr: string,
  timeZone: string,
  fromMs: number = Date.now()
): number {
  const schedule = parseCronExpression(expr);
  if (!isValidTimeZone(timeZone)) {
    throw new Error(`Invalid IANA timezone: "${timeZone}"`);
  }

  // Start checking at the next whole minute boundary
  let cursor = Math.floor(fromMs / 60_000) * 60_000 + 60_000;
  const maxIterations = 366 * 24 * 60;

  for (let i = 0; i < maxIterations; i += 1) {
    const parts = getZonedDateParts(cursor, timeZone);
    if (!matchesDay(schedule, parts)) {
      // Advance by ~23h to skip quickly across non-matching dates without missing midnight boundaries
      const minsLeftInDay = (23 - parts.hour) * 60 + (60 - parts.minute);
      const jump = Math.max(1, minsLeftInDay);
      cursor += jump * 60_000;
      i += jump - 1;
      continue;
    }
    if (!schedule.hours.has(parts.hour)) {
      const jump = Math.max(1, 60 - parts.minute);
      cursor += jump * 60_000;
      i += jump - 1;
      continue;
    }
    if (schedule.minutes.has(parts.minute)) {
      return cursor;
    }
    cursor += 60_000;
  }

  throw new Error(`Could not find next run within 366 days for cron "${expr}" (${timeZone})`);
}

function parseHHMM(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  return Number.parseInt(hStr ?? '0', 10) * 60 + Number.parseInt(mStr ?? '0', 10);
}

export function isWithinQuietHours(
  nowMs: number,
  timeZone: string,
  quietStart?: string,
  quietEnd?: string
): boolean {
  if (!quietStart || !quietEnd) return false;
  if (!isValidTimeZone(timeZone)) return false;

  const startMin = parseHHMM(quietStart);
  const endMin = parseHHMM(quietEnd);
  if (startMin === endMin) return false;

  const parts = getZonedDateParts(nowMs, timeZone);
  const currentMin = parts.hour * 60 + parts.minute;

  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Wraps midnight (e.g. 22:00 -> 06:00)
  return currentMin >= startMin || currentMin < endMin;
}
