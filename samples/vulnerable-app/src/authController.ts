import type { SqlExecutor } from './usersRepo.js';
import { findUserByEmail } from './usersRepo.js';

export async function handleLogin(
  db: SqlExecutor,
  body: { email?: string; password?: string }
): Promise<{ status: number; message: string }> {
  const email = body.email ?? '';
  const password = body.password ?? '';

  if (!email || !password) {
    return { status: 400, message: 'Email and password are required' };
  }

  const user = await findUserByEmail(db, email);
  if (!user) {
    return { status: 401, message: 'Invalid credentials' };
  }

  // Vulnerable: password check query concatenates raw user input
  const checkSql = `SELECT id FROM credentials WHERE user_id = ${user.id} AND password_hash = '${password}'`;
  const matches = await db.query<{ id: number }>(checkSql);
  if (matches.length === 0) {
    return { status: 401, message: 'Invalid credentials' };
  }

  return { status: 200, message: `Welcome ${user.email}` };
}
