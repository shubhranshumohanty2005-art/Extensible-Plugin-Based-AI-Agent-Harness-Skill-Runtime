import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';

const stagedOnly = process.argv.includes('--staged');
const BINARY_RE = /\.(png|jpe?g|gif|webp|ico|woff2?|db|db-wal|db-shm|pem|key|zip|gz)$/i;
const SAFE_TEST_FIXTURE_RE = /(?:supersecret|secretvalue|invalid_forced|abcdefgh|secretkeyvalue|9999999999|1234567890)/i;

const SECRET_RULES = [
  { id: 'groq_key', regex: /\bgsk_[A-Za-z0-9]{20,}\b/g },
  { id: 'nim_key', regex: /\bnvapi-[A-Za-z0-9_-]{20,}\b/g },
  { id: 'harness_key', regex: /\bhk_[a-f0-9]{8}_[A-Za-z0-9_-]{12,}\b/g },
  { id: 'firebase_google_key', regex: /\bAIza[0-9A-Za-z_-]{30,}\b/g },
  { id: 'pem_private_key', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { id: 'json_private_key', regex: /"private_key"\s*:\s*"[^"]{20,}"/g },
];

function shannonEntropy(text) {
  const counts = new Map();
  for (const ch of text) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / text.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function getTargetFiles() {
  const args = stagedOnly
    ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR']
    : ['ls-files', '-c', '-o', '--exclude-standard'];
  const out = execFileSync('git', args, { encoding: 'utf8' });
  return out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

const files = getTargetFiles();
const findings = [];

for (const file of files) {
  if (file === 'pnpm-lock.yaml' || BINARY_RE.test(file) || !existsSync(file)) continue;
  if (statSync(file).isDirectory()) continue;

  const isTestOrSmokeFile = /\.test\.tsx?$|scripts[\\/]smoke-live\.ts$/i.test(file);
  const content = readFileSync(file, 'utf8');
  const lines = content.split(/\r?\n/);

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx] ?? '';
    const lineNum = idx + 1;

    for (const rule of SECRET_RULES) {
      rule.regex.lastIndex = 0;
      const match = rule.regex.exec(line);
      if (match) {
        if (isTestOrSmokeFile && SAFE_TEST_FIXTURE_RE.test(match[0])) continue;
        findings.push(`${file}:${lineNum} [${rule.id}]`);
      }
    }

    // High-entropy random-looking token check (strict: prints ONLY file:line, never token values)
    const candidates = line.match(/[A-Za-z0-9+/=_-]{36,}/g) ?? [];
    for (const tok of candidates) {
      if (tok.includes('/') || tok.includes('://') || tok.startsWith('sha')) continue;
      if (!/[A-Z]/.test(tok) || !/[a-z]/.test(tok) || !/[0-9]/.test(tok)) continue;
      if (isTestOrSmokeFile && SAFE_TEST_FIXTURE_RE.test(tok)) continue;
      if (shannonEntropy(tok) >= 4.35) {
        findings.push(`${file}:${lineNum} [high_entropy_string]`);
      }
    }
  }
}

if (findings.length > 0) {
  console.error(`[secret-scan] Blocked: found ${findings.length} potential secret match(es):`);
  for (const item of findings) {
    console.error(`  - ${item}`);
  }
  process.exit(1);
}

console.log(`[secret-scan] CLEAN (${files.length} file(s) scanned${stagedOnly ? ', staged' : ''})`);
