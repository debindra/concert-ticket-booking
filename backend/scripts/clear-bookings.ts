/**
 * For local testing only. Permanently deletes bookings and their payments, and puts the tickets
 * back on sale. Give a user ID to clear one user, or nothing to clear everyone:
 *
 *   npm run clear-bookings -- asha
 *   npm run clear-bookings
 */
import { loadConfig } from '../src/shared/config.js';
import { createPool, withTransaction } from '../src/shared/db.js';

const config = loadConfig();
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(config.databaseUrl).hostname)) {
  throw new Error('Refusing to run: DATABASE_URL is not a local database.');
}

const userId = process.argv[2] ?? null;
const pool = createPool(config);
try {
  const count = await withTransaction(pool, async (tx) => {
    // Lock the bookings before their tickets, in the same order as the app.
    const { rows } = await tx.query<{ id: string }>(
      'SELECT id FROM bookings WHERE $1::text IS NULL OR user_id = $1 ORDER BY id FOR UPDATE',
      [userId],
    );
    const ids = rows.map((row) => row.id);
    await tx.query(
      "UPDATE tickets SET status = 'available', booking_id = NULL WHERE booking_id = ANY($1)",
      [ids],
    );
    await tx.query('DELETE FROM payments WHERE booking_id = ANY($1)', [ids]);
    await tx.query('DELETE FROM booking_items WHERE booking_id = ANY($1)', [ids]);
    await tx.query('DELETE FROM bookings WHERE id = ANY($1)', [ids]);
    return ids.length;
  });
  console.log(`Deleted ${count} booking(s) for ${userId ?? 'all users'}.`);
} finally {
  await pool.end();
}
