import pg from 'pg';
import type { Config } from './config.js';

export type Pool = pg.Pool;
/** A connection with an open transaction. */
export type Tx = pg.PoolClient;
/** Anything that can run a query: the pool, or an open transaction. */
export type Db = Pool | Tx;

const QUERY_TIMEOUT_MS = 10_000;
/** Lets the database cancel a slow query first, which keeps the connection usable. */
const TIMEOUT_MARGIN_MS = 1_000;

export function createPool(
  config: Pick<Config, 'databaseUrl'>,
  { queryTimeoutMs = QUERY_TIMEOUT_MS } = {},
): Pool {
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: 20,
    // Fail a request rather than let it queue forever when the database is overloaded.
    connectionTimeoutMillis: 10_000,
    // The database stops a slow query. If the database itself goes silent, we stop waiting for it.
    statement_timeout: queryTimeoutMs,
    query_timeout: queryTimeoutMs + TIMEOUT_MARGIN_MS,
    keepAlive: true,
  });
  // Without a listener, losing an idle connection would crash the process.
  pool.on('error', (error) => console.error('Idle database connection failed:', error.message));
  return pool;
}

/** Runs `fn` in one transaction: everything commits, or nothing does. */
export async function withTransaction<T>(pool: Pool, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  // The pool only listens to idle connections. Without a listener, losing this one would crash the
  // process. There is nothing to do here, because the next query on it fails and ends `fn`.
  const ignoreLostConnection = () => undefined;
  tx.on('error', ignoreLostConnection);
  let broken: Error | undefined;
  try {
    // READ COMMITTED is enough: safety comes from row locks and unique indexes.
    await tx.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await fn(tx);
    await tx.query('COMMIT');
    return result;
  } catch (error) {
    await tx.query('ROLLBACK').catch((rollbackError: Error) => {
      broken = rollbackError;
    });
    throw error;
  } finally {
    tx.off('error', ignoreLostConnection);
    // A connection that could not roll back is discarded, not reused.
    tx.release(broken);
  }
}
