import { buildApp } from './app.js';
import { releaseExpired } from './modules/booking/index.js';
import { createSimulatedProvider, recoverPayments } from './modules/payment/index.js';
import { seedDemoSales } from './seed/demo-sales.js';
import { seed } from './seed/seed.js';
import { loadConfig } from './shared/config.js';
import { createPool, warmUp } from './shared/db.js';
import { startJob } from './shared/jobs.js';
import { migrate } from './shared/migrate.js';

const EXPIRY_INTERVAL_MS = 5_000;
const RECOVERY_INTERVAL_MS = 10_000;

const config = loadConfig();
const pool = createPool(config);
await migrate(pool);
await seed(pool);
await seedDemoSales(pool);

const provider = createSimulatedProvider();
const app = buildApp({ pool, config, provider });
const stopExpiry = startJob(
  EXPIRY_INTERVAL_MS,
  () => releaseExpired(pool),
  (error) => app.log.error(error, 'Releasing expired holds failed'),
);
const logPaymentError = (error: unknown) => app.log.error(error, 'Recovering a payment failed');
const stopRecovery = startJob(
  RECOVERY_INTERVAL_MS,
  () => recoverPayments({ pool, provider }, logPaymentError),
  logPaymentError,
);
// The health check answers only once the server listens, so no buyer arrives before this is done.
await warmUp(pool);
await app.listen({ port: config.port, host: '0.0.0.0' });

/** Finishes the work in progress before exiting, so a deployment never cuts off a booking. */
async function shutDown(): Promise<void> {
  await app.close();
  await Promise.all([stopExpiry(), stopRecovery()]);
  await pool.end();
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void shutDown());
