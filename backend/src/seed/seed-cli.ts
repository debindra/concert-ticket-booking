import { loadConfig } from '../shared/config.js';
import { createPool } from '../shared/db.js';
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
