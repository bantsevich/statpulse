import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';

describe('app', () => {
  it('GET /health returns ok', async () => {
    const res = await request(createApp()).get('/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('GET /ready returns 200 with db and redis ok', async () => {
    const res = await request(createApp()).get('/ready');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ready: true, checks: { db: 'ok', redis: 'ok' } });
  });
});
