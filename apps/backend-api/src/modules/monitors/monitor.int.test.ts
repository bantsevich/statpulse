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
