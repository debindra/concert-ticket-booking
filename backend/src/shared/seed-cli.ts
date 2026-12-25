import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { seed } from './seed.js';

const pool = createPool(loadConfig());
try {
  await seed(pool);
  console.log('Done: seed');
} finally {
  await pool.end();
}
