import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { AppError } from '../src/shared/errors.js';
import { testConfig, testPool } from './helpers.js';

describe('app', () => {
  it('reports healthy when the database answers', async () => {
    const app = buildApp({ pool: testPool, config: testConfig });
    const response = await app.inject('/health');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('reports unhealthy when the database is unreachable', async () => {
    const pool = new pg.Pool({ connectionString: 'postgres://nobody@127.0.0.1:1/none' });
    const app = buildApp({ pool, config: testConfig });
    expect((await app.inject('/health')).statusCode).toBe(503);
    await pool.end();
  });

  it('returns application errors in the documented shape', async () => {
    const app = buildApp({ pool: testPool, config: testConfig });
    app.get('/boom', () => {
      throw new AppError(409, 'SOLD_OUT', 'Not enough tickets left.', { remaining: { VIP: 1 } });
    });
    const response = await app.inject('/boom');
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: {
        code: 'SOLD_OUT',
        message: 'Not enough tickets left.',
        details: { remaining: { VIP: 1 } },
      },
    });
  });

  it('never returns the details of an unexpected error', async () => {
    const app = buildApp({ pool: testPool, config: testConfig });
    app.get('/boom', () => {
      throw new Error('password is hunter2');
    });
    const response = await app.inject('/boom');
    expect(response.statusCode).toBe(500);
    expect(response.json().error.code).toBe('INTERNAL');
    expect(response.body).not.toContain('hunter2');
  });

  it('answers an unknown route in the same shape', async () => {
    const app = buildApp({ pool: testPool, config: testConfig });
    const response = await app.inject('/nope');
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe('NOT_FOUND');
  });
});
