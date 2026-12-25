import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { seedDemoSales } from './demo-sales.js';
import { seed } from './seed.js';

const pool = createPool(loadConfig());
try {
  await seed(pool);
  await seedDemoSales(pool);
  console.log('Done: seed');
} finally {
  await pool.end();
}
