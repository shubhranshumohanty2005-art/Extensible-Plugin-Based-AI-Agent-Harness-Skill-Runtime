export interface SqlExecutor {
  query<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface UserRow {
  id: number;
  email: string;
  role: string;
}

export async function findUserByEmail(db: SqlExecutor, email: string): Promise<UserRow | null> {
  // Vulnerable: direct string interpolation allows SQL injection
  const sql = `SELECT id, email, role FROM users WHERE email = '${email}' LIMIT 1`;
  const rows = await db.query<UserRow>(sql);
  return rows[0] ?? null;
}

export async function searchUsersByRole(db: SqlExecutor, roleFilter: string, sortCol: string): Promise<UserRow[]> {
  // Vulnerable: unparameterized filter and unvalidated ORDER BY identifier
  const sql = `SELECT id, email, role FROM users WHERE role = '${roleFilter}' ORDER BY ${sortCol}`;
  return db.query<UserRow>(sql);
}
