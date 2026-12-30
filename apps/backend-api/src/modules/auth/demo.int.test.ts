import { prisma } from '@statpulse/database';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { seedDemo } from '../../scripts/seed-demo';
import { resetDatabase } from '../../test/db';

async function demoToken() {
  const res = await request(createApp()).post('/auth/demo');
  return res.body.data.token as string;
}

describe('demo account', () => {
  beforeEach(resetDatabase);

  it('returns 404 when the demo account is not seeded', async () => {
    const res = await request(createApp()).post('/auth/demo');

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Demo is not available');
  });

  it('returns a token for the seeded demo user', async () => {
    await seedDemo();

    const res = await request(createApp()).post('/auth/demo');

    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ email: 'demo@statpulse.dev', isDemo: true });
    expect(res.body.data.token).toEqual(expect.any(String));
  });

  it('lets the demo user read monitors', async () => {
    await seedDemo();
    const token = await demoToken();

    const res = await request(createApp()).get('/monitors').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(4);
  });

  it('demo user gets 403 on every write', async () => {
    await seedDemo();
    const token = await demoToken();
    const app = createApp();
    const auth = { Authorization: `Bearer ${token}` };
    const monitor = await prisma.monitor.findFirstOrThrow({ where: { user: { isDemo: true } } });

    const responses = await Promise.all([
      request(app).post('/monitors').set(auth).send({ url: 'https://example.com' }),
      request(app).patch(`/monitors/${monitor.id}`).set(auth).send({ isActive: false }),
      request(app).delete(`/monitors/${monitor.id}`).set(auth),
      request(app)
        .post('/alert-channels')
        .set(auth)
        .send({ type: 'EMAIL', name: 'x', config: { email: 'a@b.co' } }),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(403);
      expect(res.body.error).toBe('The demo account is read-only');
    }
  });

  it('seed is idempotent', async () => {
    await seedDemo();
    const monitorsAfterFirst = await prisma.monitor.count();

    await seedDemo();

    expect(await prisma.user.count({ where: { isDemo: true } })).toBe(1);
    expect(await prisma.monitor.count()).toBe(monitorsAfterFirst);
    expect(await prisma.alertChannel.count()).toBe(1);
  });
});
