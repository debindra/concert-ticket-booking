import { readdir, readFile } from 'node:fs/promises';
import { withTransaction, type Pool } from './db.js';

const MIGRATIONS = new URL('./migrations/', import.meta.url);
/** Any fixed number works; it only has to be the same in every instance. */
const MIGRATION_LOCK = 72_001;

/** Applies new migrations in file-name order. Safe to run from several instances at once. */
export async function migrate(pool: Pool): Promise<void> {
  const files = (await readdir(MIGRATIONS)).filter((name) => name.endsWith('.sql')).sort();
  await withTransaction(pool, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
    await tx.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)');
    const { rows } = await tx.query<{ name: string }>('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((row) => row.name));
    for (const file of files.filter((name) => !applied.has(name))) {
      await tx.query(await readFile(new URL(file, MIGRATIONS), 'utf8'));
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    }
  });
}
