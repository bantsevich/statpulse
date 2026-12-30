import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { resetDatabase } from '../../test/db';

describe('auth rate limits', () => {
  beforeEach(resetDatabase);

  it('returns 429 on the 11th failed login from one IP', async () => {
    const app = createApp();
    const credentials = { email: 'nobody@example.com', password: 'wrong-password' };

    for (let attempt = 0; attempt < 10; attempt++) {
      const res = await request(app).post('/auth/login').send(credentials);
      expect(res.status).toBe(401);
    }

    const res = await request(app).post('/auth/login').send(credentials);
    expect(res.status).toBe(429);
    expect(res.body.error).toBe('Too many requests, try again later');
  });

  it('sets security headers', async () => {
    const res = await request(createApp()).get('/health');

    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
