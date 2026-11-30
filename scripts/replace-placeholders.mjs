import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';

const BINARY_RE = /\.(png|jpe?g|gif|webp|ico|woff2?|db|db-wal|db-shm|pem|key|zip|gz)$/i;
const EXCLUDED_FILES = new Set([
  'CHANGELOG.md',
  'docs/PUBLISH-CHECKLIST.md',
  'scripts/replace-placeholders.mjs',
]);

function parseArgs(argv) {
  let owner = '';
  let repo = '';
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--owner') {
      owner = argv[++i] ?? '';
    } else if (arg.startsWith('--owner=')) {
      owner = arg.slice('--owner='.length);
    } else if (arg === '--repo') {
      repo = argv[++i] ?? '';
    } else if (arg.startsWith('--repo=')) {
      repo = arg.slice('--repo='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/replace-placeholders.mjs --owner <owner> --repo <repo> [--dry-run]');
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }

  const slugRe = /^[A-Za-z0-9._-]+$/;
  if (!owner || !repo || !slugRe.test(owner) || !slugRe.test(repo)) {
    console.error('Usage: node scripts/replace-placeholders.mjs --owner <owner> --repo <repo> [--dry-run]');
    process.exit(2);
  }

  return { owner, repo, dryRun };
}

function getTrackedFiles() {
  const out = execFileSync('git', ['ls-files'], { encoding: 'utf8' });
  return out
    .split(/\r?\n/)
    .map((f) => f.trim())
    .filter(Boolean);
}

const { owner, repo, dryRun } = parseArgs(process.argv.slice(2));
const target = `${owner}/${repo}`;
const files = getTrackedFiles();

let totalFiles = 0;
let totalReplacements = 0;

for (const file of files) {
  if (EXCLUDED_FILES.has(file) || BINARY_RE.test(file) || !existsSync(file)) continue;
  if (statSync(file).isDirectory()) continue;

  const original = readFileSync(file, 'utf8');
  if (!original.includes('OWNER/REPO')) continue;

  const lines = original.split(/\r?\n/);
  const changedLines = [];
  let fileCount = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.includes('OWNER/REPO')) continue;
    const matches = line.split('OWNER/REPO').length - 1;
    fileCount += matches;
    const replaced = line.replaceAll('OWNER/REPO', target);
    changedLines.push({ lineNum: i + 1, before: line, after: replaced });
  }

  totalFiles += 1;
  totalReplacements += fileCount;

  console.log(`\n${dryRun ? '[dry-run]' : '[updated]'} ${file} (${fileCount} replacement(s))`);
  for (const ch of changedLines) {
    console.log(`  L${ch.lineNum}:`);
    console.log(`    - ${ch.before}`);
    console.log(`    + ${ch.after}`);
  }

  if (!dryRun) {
    writeFileSync(file, original.replaceAll('OWNER/REPO', target), 'utf8');
  }
}

console.log(
  `\nSummary (${dryRun ? 'dry-run, no files written' : 'applied'}): ${totalReplacements} replacement(s) across ${totalFiles} file(s) -> "${target}".`
);
