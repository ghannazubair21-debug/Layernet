export interface MigrationExecutor {
  exec(sql: string): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  transaction<T>(fn: (tx: MigrationExecutor) => Promise<T>): Promise<T>;
}
export interface Migration {
  id: string;
  sql: string;
  checksum: string;
}
export function migrationChecksum(text: string): string;
export function loadMigrations(directory: string): Promise<Migration[]>;
export function applyMigrations(
  db: MigrationExecutor,
  migrations: Migration[],
): Promise<{ applied: string[]; alreadyApplied: string[] }>;
