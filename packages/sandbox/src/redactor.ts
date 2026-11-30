const DEFAULT_SECRET_PATTERNS: RegExp[] = [
  /hk_[A-Za-z0-9]{6,}_[A-Za-z0-9_-]{8,}/g,
  /gsk_[A-Za-z0-9]{16,}/g,
  /nvapi-[A-Za-z0-9_-]{16,}/g,
  /AIza[0-9A-Za-z_-]{30,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /Bearer\s+[A-Za-z0-9._-]{20,}/gi,
  /((?:api[_-]?key|token|secret|password|private[_-]?key)\s*[:=]\s*['"]?)([A-Za-z0-9._+/=-]{12,})(['"]?)/gi,
];

const ENV_SECRET_KEYS = [
  'GROQ_API_KEY',
  'NVIDIA_API_KEY',
  'FIREBASE_PRIVATE_KEY',
  'HARNESS_API_KEY',
];

export class SecretRedactor {
  private readonly literals = new Set<string>();

  constructor(initialSecrets: string[] = [], includeEnv = true) {
    for (const s of initialSecrets) {
      this.registerSecret(s);
    }
    if (includeEnv) {
      for (const key of ENV_SECRET_KEYS) {
        const val = process.env[key];
        if (val) {
          this.registerSecret(val);
          this.registerSecret(val.replace(/\\n/g, '\n'));
        }
      }
    }
  }

  registerSecret(secret: string | undefined | null): void {
    if (!secret) return;
    const trimmed = secret.trim();
    if (trimmed.length >= 8) {
      this.literals.add(trimmed);
    }
  }

  redactString(input: string): string {
    let out = input;

    for (const literal of this.literals) {
      if (out.includes(literal)) {
        out = out.split(literal).join('[REDACTED]');
      }
    }

    for (let i = 0; i < DEFAULT_SECRET_PATTERNS.length; i += 1) {
      const pattern = DEFAULT_SECRET_PATTERNS[i];
      if (!pattern) continue;
      if (i === 5) {
        out = out.replace(pattern, 'Bearer [REDACTED]');
      } else if (i === 6) {
        out = out.replace(pattern, '$1[REDACTED]$3');
      } else {
        out = out.replace(pattern, '[REDACTED]');
      }
    }

    return out;
  }

  redact<T>(value: T): T {
    if (typeof value === 'string') {
      return this.redactString(value) as T;
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.redact(item)) as T;
    }
    if (value !== null && typeof value === 'object') {
      const result: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        result[k] = this.redact(v);
      }
      return result as T;
    }
    return value;
  }
}
