import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

function parseDotEnv(filePath) {
  const result = {};
  if (!existsSync(filePath)) return result;
  for (const rawLine of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) result[key] = val;
  }
  return result;
}

function isPlaceholder(value) {
  if (!value) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return /^your[-_]/i.test(trimmed) || trimmed === 'changeme' || trimmed === 'placeholder';
}

function extractEmailDomain(email) {
  if (typeof email !== 'string') return 'unknown';
  const atIdx = email.indexOf('@');
  if (atIdx === -1 || atIdx === email.length - 1) return 'unknown';
  return email.slice(atIdx + 1);
}

const repoRoot = process.cwd();
const fileEnv = parseDotEnv(path.join(repoRoot, '.env'));
const env = { ...fileEnv, ...process.env };

let hasFailure = false;
function report(passed, label, detail) {
  const tag = passed ? '[PASS]' : '[FAIL]';
  if (!passed) hasFailure = true;
  console.log(`${tag} ${label}: ${detail}`);
}

// 1. Validate VITE_FIREBASE_* variables
const requiredViteVars = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
];
const missingViteVars = requiredViteVars.filter((name) => isPlaceholder(env[name]));
if (missingViteVars.length === 0) {
  report(
    true,
    'VITE_FIREBASE_* variables',
    `All ${requiredViteVars.length} required web config variables are set (project: ${env.VITE_FIREBASE_PROJECT_ID})`
  );
} else {
  report(
    false,
    'VITE_FIREBASE_* variables',
    `Missing or placeholder values for: ${missingViteVars.join(', ')}`
  );
}

// 2. Validate Service Account / Firebase Admin credentials
let adminProjectId = null;
const saPathRaw = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
const emulatorHost = env.FIREBASE_AUTH_EMULATOR_HOST?.trim();
const hasInlineAdmin =
  !isPlaceholder(env.FIREBASE_PROJECT_ID) &&
  !isPlaceholder(env.FIREBASE_CLIENT_EMAIL) &&
  !isPlaceholder(env.FIREBASE_PRIVATE_KEY);

if (saPathRaw) {
  const resolvedSa = path.isAbsolute(saPathRaw) ? saPathRaw : path.resolve(repoRoot, saPathRaw);
  if (!existsSync(resolvedSa)) {
    report(false, 'Firebase Admin credentials', 'GOOGLE_APPLICATION_CREDENTIALS file does not exist.');
  } else {
    try {
      const parsed = JSON.parse(readFileSync(resolvedSa, 'utf8'));
      const pid = typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '';
      const emailDomain = extractEmailDomain(parsed.client_email);
      const hasPrivKey = typeof parsed.private_key === 'string' && parsed.private_key.includes('PRIVATE KEY');
      if (parsed.type !== 'service_account' || !pid || emailDomain === 'unknown' || !hasPrivKey) {
        report(
          false,
          'Firebase Admin credentials',
          'Service account JSON is missing required service_account fields (project_id, client_email, or private_key).'
        );
      } else {
        adminProjectId = pid;
        report(
          true,
          'Firebase Admin credentials',
          `Service account JSON valid (project_id=${pid}, client_email_domain=@${emailDomain})`
        );
      }
    } catch {
      report(false, 'Firebase Admin credentials', 'GOOGLE_APPLICATION_CREDENTIALS could not be parsed as JSON.');
    }
  }
} else if (hasInlineAdmin) {
  adminProjectId = env.FIREBASE_PROJECT_ID.trim();
  const emailDomain = extractEmailDomain(env.FIREBASE_CLIENT_EMAIL);
  report(
    true,
    'Firebase Admin credentials',
    `Inline service account env vars present (project_id=${adminProjectId}, client_email_domain=@${emailDomain})`
  );
} else if (emulatorHost) {
  adminProjectId = env.FIREBASE_PROJECT_ID?.trim() || null;
  report(true, 'Firebase Admin credentials', `Using Firebase Auth Emulator at ${emulatorHost}`);
} else {
  report(
    false,
    'Firebase Admin credentials',
    'Missing GOOGLE_APPLICATION_CREDENTIALS service account file (or inline FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY)'
  );
}

// 3. Validate matching Firebase Project IDs
const projectSources = [];
if (!isPlaceholder(env.VITE_FIREBASE_PROJECT_ID)) {
  projectSources.push(`VITE_FIREBASE_PROJECT_ID=${env.VITE_FIREBASE_PROJECT_ID.trim()}`);
}
if (!isPlaceholder(env.FIREBASE_PROJECT_ID)) {
  projectSources.push(`FIREBASE_PROJECT_ID=${env.FIREBASE_PROJECT_ID.trim()}`);
}
if (adminProjectId) {
  projectSources.push(`service_account.project_id=${adminProjectId}`);
}
const uniqueProjectIds = new Set(projectSources.map((entry) => entry.split('=')[1]));
if (projectSources.length >= 2 && uniqueProjectIds.size === 1) {
  const [matchedId] = [...uniqueProjectIds];
  report(true, 'Project ID match', `All configured project IDs match (${matchedId})`);
} else if (uniqueProjectIds.size > 1) {
  report(false, 'Project ID match', `Mismatched project IDs across ${projectSources.join(', ')}`);
} else {
  report(
    false,
    'Project ID match',
    'Need both client (VITE_FIREBASE_PROJECT_ID) and server (FIREBASE_PROJECT_ID / service_account.project_id) set and matching'
  );
}

// 4. Google Sign-In provider & authorized domains check
const authDomain = env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || '';
if (!isPlaceholder(authDomain)) {
  report(
    true,
    'Google provider & authorized domains',
    `authDomain=${authDomain}. Confirm in Firebase Console -> Authentication -> Sign-in method (Google enabled) and Settings -> Authorized domains include "127.0.0.1" and "localhost".`
  );
} else {
  report(
    false,
    'Google provider & authorized domains',
    'VITE_FIREBASE_AUTH_DOMAIN is missing; cannot verify Firebase authDomain. Authorized domains must also include "127.0.0.1" and "localhost".'
  );
}

if (hasFailure) {
  console.log('\nAuth setup check: FAIL');
  process.exit(1);
}
console.log('\nAuth setup check: PASS');
