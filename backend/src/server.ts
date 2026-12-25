import { buildApp } from './app.js';
import { loadConfig } from './shared/config.js';
import { createPool } from './shared/db.js';
import { migrate } from './shared/migrate.js';
import { seed } from './shared/seed.js';

const config = loadConfig();
const pool = createPool(config);
await migrate(pool);
await seed(pool);

const app = buildApp({ pool, config });
await app.listen({ port: config.port, host: '0.0.0.0' });
