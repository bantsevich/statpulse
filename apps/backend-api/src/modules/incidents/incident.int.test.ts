import { prisma } from '@statpulse/database';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { createActiveUser } from '../../test/auth';
import { resetDatabase } from '../../test/db';

async function monitorWithIncidents(userId: string, name: string) {
  const monitor = await prisma.monitor.create({ data: { userId, url: 'https://example.com', name } });
  await prisma.incident.create({
    data: { monitorId: monitor.id, reason: 'Timeout', startedAt: new Date(Date.now() - 600_000) },
  });
  await prisma.incident.create({
    data: {
      monitorId: monitor.id,
      reason: 'HTTP 503',
      startedAt: new Date(Date.now() - 7200_000),
      resolvedAt: new Date(Date.now() - 3600_000),
    },
  });
  return monitor;
}

describe('incidents', () => {
  beforeEach(resetDatabase);

  it("GET /incidents?status=open returns only the caller's open incidents with their monitor", async () => {
    const user = await createActiveUser();
    const stranger = await createActiveUser();
    const monitor = await monitorWithIncidents(user.id, 'Mine');
    await monitorWithIncidents(stranger.id, 'Theirs');

    const res = await request(createApp()).get('/incidents?status=open').set('Authorization', `Bearer ${user.token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({
      reason: 'Timeout',
      resolvedAt: null,
      monitor: { id: monitor.id, name: 'Mine', url: 'https://example.com' },
    });
  });

  it('GET /incidents returns open and resolved incidents, newest first', async () => {
    const user = await createActiveUser();
    await monitorWithIncidents(user.id, 'Mine');

    const res = await request(createApp()).get('/incidents').set('Authorization', `Bearer ${user.token}`);

    expect(res.body.data.map((incident: { reason: string }) => incident.reason)).toEqual(['Timeout', 'HTTP 503']);
  });

  it('rejects an unknown status filter', async () => {
    const user = await createActiveUser();

    const res = await request(createApp()).get('/incidents?status=closed').set('Authorization', `Bearer ${user.token}`);

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('status must be open or resolved');
  });
});
