import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@statpulse/database';
import { createApp } from '../../app';
import { createActiveUser } from '../../test/auth';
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

describe('registration on request', () => {
  beforeEach(resetDatabase);

  const credentials = { email: 'applicant@example.com', password: 'password123' };

  it('creates a PENDING request and returns 202 without a token', async () => {
    const res = await request(createApp())
      .post('/auth/register')
      .send({ ...credentials, reason: 'Recruiter at Acme' });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({ data: { status: 'PENDING' } });
    const user = await prisma.user.findUniqueOrThrow({ where: { email: credentials.email } });
    expect(user.status).toBe('PENDING');
    expect(user.reason).toBe('Recruiter at Acme');
  });

  it('returns 409 for a duplicate pending email in any letter case', async () => {
    const app = createApp();
    await request(app).post('/auth/register').send(credentials);

    const res = await request(app)
      .post('/auth/register')
      .send({ ...credentials, email: 'Applicant@Example.com' });

    expect(res.status).toBe(409);
  });

  it('returns 409, not 500, when the same email registers twice at once', async () => {
    const app = createApp();

    const responses = await Promise.all([
      request(app).post('/auth/register').send(credentials),
      request(app).post('/auth/register').send(credentials),
    ]);

    expect(responses.map((res) => res.status).sort()).toEqual([202, 409]);
  });

  it('refuses login while the request is pending', async () => {
    const app = createApp();
    await request(app).post('/auth/register').send(credentials);

    const res = await request(app).post('/auth/login').send(credentials);

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Your access request is awaiting approval');
  });

  it('refuses login after the request was declined', async () => {
    const app = createApp();
    await request(app).post('/auth/register').send(credentials);
    await prisma.user.update({ where: { email: credentials.email }, data: { status: 'REJECTED' } });

    const res = await request(app).post('/auth/login').send(credentials);

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Your access request was declined');
  });

  it('lets an ACTIVE user log in and returns role and isDemo from /auth/me', async () => {
    const app = createApp();
    await request(app).post('/auth/register').send(credentials);
    await prisma.user.update({ where: { email: credentials.email }, data: { status: 'ACTIVE' } });

    const login = await request(app).post('/auth/login').send(credentials);
    const me = await request(app).get('/auth/me').set('Authorization', `Bearer ${login.body.data.token}`);

    expect(login.status).toBe(200);
    expect(me.body.data).toMatchObject({ email: credentials.email, role: 'USER', isDemo: false });
  });

  it('rejects a token whose user is no longer ACTIVE', async () => {
    const { id, token } = await createActiveUser();
    await prisma.user.update({ where: { id }, data: { status: 'REJECTED' } });

    const res = await request(createApp()).get('/monitors').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Account is not active');
  });

  it('returns 503 when the pending request limit is reached', async () => {
    await prisma.user.createMany({
      data: Array.from({ length: 50 }, (_, index) => ({ email: `pending-${index}@example.com`, passwordHash: 'x' })),
    });

    const res = await request(createApp()).post('/auth/register').send(credentials);

    expect(res.status).toBe(503);
    expect(res.body.error).toBe('Registration requests are temporarily closed');
  });
});
