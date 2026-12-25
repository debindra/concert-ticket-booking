import pg from 'pg';
import { migrate } from '../src/shared/migrate.js';
import { ADMIN_DATABASE_URL, TEST_DATABASE_URL } from './test-database.js';

export default async function setup(): Promise<void> {
  const admin = new pg.Client({ connectionString: ADMIN_DATABASE_URL });
  await admin.connect();
  // Start from an empty database so the migrations themselves are tested too.
  await admin.query('DROP DATABASE IF EXISTS concert_ticket_booking_test WITH (FORCE)');
  await admin.query('CREATE DATABASE concert_ticket_booking_test');
  await admin.end();

  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
  await migrate(pool);
  await pool.end();
}
