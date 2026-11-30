import 'dotenv/config';
import { createFirebaseAdminVerifier, readFirebaseConfigFromEnv } from '../packages/auth/dist/index.js';
import { HarnessStore, type UserRole } from '../packages/store/dist/index.js';

function parseArgs(argv: string[]): { uid?: string; email?: string; role?: UserRole } {
  const out: { uid?: string; email?: string; role?: UserRole } = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--uid' && next) {
      out.uid = next;
      i += 1;
    } else if (arg === '--email' && next) {
      out.email = next;
      i += 1;
    } else if (arg === '--role' && next) {
      if (next !== 'admin' && next !== 'user' && next !== 'viewer') {
        throw new Error(`Invalid role '${next}'. Must be admin | user | viewer.`);
      }
      out.role = next;
      i += 1;
    }
  }
  return out;
}

async function main(): Promise<void> {
  const { uid, email, role } = parseArgs(process.argv.slice(2));
  if (!role || (!uid && !email)) {
    console.error('Usage: tsx scripts/set-role.ts (--uid <uid> | --email <email>) --role <admin|user|viewer>');
    process.exit(1);
  }

  const verifier = createFirebaseAdminVerifier(readFirebaseConfigFromEnv());
  const user = uid ? await verifier.getUser(uid) : await verifier.getUserByEmail(email!);

  await verifier.setCustomUserClaims(user.uid, { ...(user.customClaims ?? {}), role });
  await verifier.revokeRefreshTokens(user.uid);

  const dbPath = process.env.DB_PATH || './data/harness.db';
  const store = new HarnessStore(dbPath);
  try {
    store.upsertUser({
      uid: user.uid,
      email: user.email ?? email ?? null,
      role,
    });
    store.appendAuditLog({
      uid: 'cli:set-role',
      action: 'user.role_change',
      resource: `user:${user.uid}`,
      result: 'allowed',
      details: { role, source: 'scripts/set-role.ts' },
    });
  } finally {
    store.close();
  }

  console.log(
    `Updated Firebase custom claim role='${role}' and revoked refresh tokens for uid=${user.uid} (${user.email ?? 'no-email'}).`
  );
}

main().catch((err) => {
  console.error('Failed to set role:', err instanceof Error ? err.message : err);
  process.exit(1);
});
