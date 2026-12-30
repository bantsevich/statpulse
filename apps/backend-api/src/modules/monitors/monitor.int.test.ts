import { prisma } from '@statpulse/database';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { createActiveUser } from '../../test/auth';
import { resetDatabase } from '../../test/db';

const monitorInput = {
  url: 'https://example.com',
  method: 'GET',
  expectedStatus: 200,
  intervalSeconds: 60,
  timeoutMs: 5000,
};

describe('monitors', () => {
  beforeEach(resetDatabase);

  it('returns 403 when creating the 11th monitor', async () => {
    const app = createApp();
    const { token } = await createActiveUser();

    for (let index = 0; index < 10; index++) {
      const res = await request(app).post('/monitors').set('Authorization', `Bearer ${token}`).send(monitorInput);
      expect(res.status).toBe(201);
    }

    const res = await request(app).post('/monitors').set('Authorization', `Bearer ${token}`).send(monitorInput);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Monitor limit reached (10)');
  });
});

describe('monitor uptime and summary', () => {
  beforeEach(resetDatabase);

  async function monitorWithResults() {
    const user = await createActiveUser();
    const monitor = await prisma.monitor.create({
      data: { userId: user.id, url: 'https://example.com', name: 'Example' },
    });
    const now = Date.now();
    await prisma.monitorResult.createMany({
      data: [
        {
          monitorId: monitor.id,
          responseTimeMs: 120,
          statusCode: 200,
          isUp: true,
          createdAt: new Date(now - 3 * 3600_000),
        },
        {
          monitorId: monitor.id,
          responseTimeMs: 130,
          statusCode: 200,
          isUp: true,
          createdAt: new Date(now - 2 * 3600_000),
        },
        {
          monitorId: monitor.id,
          responseTimeMs: 140,
          statusCode: 200,
          isUp: true,
          createdAt: new Date(now - 3600_000),
        },
        {
          monitorId: monitor.id,
          responseTimeMs: 900,
          statusCode: 503,
          isUp: false,
          errorMessage: 'Expected status 200, got 503',
          createdAt: new Date(now - 60_000),
        },
      ],
    });
    return { user, monitor };
  }

  it('GET /monitors includes uptime24h and a 24-segment statusBar24h', async () => {
    const { user } = await monitorWithResults();

    const res = await request(createApp()).get('/monitors').set('Authorization', `Bearer ${user.token}`);

    expect(res.status).toBe(200);
    expect(res.body.data[0].uptime24h).toBe(0.75);
    expect(res.body.data[0].statusBar24h).toHaveLength(24);
    expect(res.body.data[0].statusBar24h[23].availability).toBe(0);
  });

  it('GET /monitors/:id/summary returns uptime windows and the last result', async () => {
    const { user, monitor } = await monitorWithResults();

    const res = await request(createApp())
      .get(`/monitors/${monitor.id}/summary`)
      .set('Authorization', `Bearer ${user.token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.uptime).toEqual({ h24: 0.75, d7: 0.75, d30: 0.75 });
    expect(res.body.data.lastResult).toMatchObject({
      statusCode: 503,
      responseTimeMs: 900,
      isUp: false,
      errorMessage: 'Expected status 200, got 503',
    });
  });

  it('monitor without results', async () => {
    const user = await createActiveUser();
    const monitor = await prisma.monitor.create({ data: { userId: user.id, url: 'https://example.com' } });
    const app = createApp();
    const auth = { Authorization: `Bearer ${user.token}` };

    const list = await request(app).get('/monitors').set(auth);
    const summary = await request(app).get(`/monitors/${monitor.id}/summary`).set(auth);

    expect(list.body.data[0].uptime24h).toBeNull();
    expect(
      list.body.data[0].statusBar24h.every((segment: { availability: unknown }) => segment.availability === null),
    ).toBe(true);
    expect(summary.body.data).toEqual({ uptime: { h24: null, d7: null, d30: null }, lastResult: null });
  });

  it("GET /monitors/:id/summary returns 404 for another user's monitor", async () => {
    const { monitor } = await monitorWithResults();
    const stranger = await createActiveUser();

    const res = await request(createApp())
      .get(`/monitors/${monitor.id}/summary`)
      .set('Authorization', `Bearer ${stranger.token}`);

    expect(res.status).toBe(404);
  });
});
