import { prisma } from '@statpulse/database';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { seedDemo } from '../../scripts/seed-demo';
import { createActiveUser } from '../../test/auth';
import { resetDatabase } from '../../test/db';

const applicant = { email: 'applicant@example.com', password: 'password123', reason: 'Recruiter' };

async function adminAuth() {
  const admin = await createActiveUser('admin@example.com');
  await prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });
  return { Authorization: `Bearer ${admin.token}` };
}

describe('admin access requests', () => {
  beforeEach(resetDatabase);

  it('returns 403 for non-admin users', async () => {
    const { token } = await createActiveUser();

    const res = await request(createApp()).get('/admin/users').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Admin access required');
  });

  it('lists pending requests with their reason', async () => {
    const app = createApp();
    await request(app).post('/auth/register').send(applicant);

    const res = await request(app)
      .get('/admin/users')
      .set(await adminAuth());

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      {
        id: expect.any(String),
        email: applicant.email,
        reason: 'Recruiter',
        status: 'PENDING',
        createdAt: expect.any(String),
      },
    ]);
  });

  it('approving a request lets the user log in', async () => {
    const app = createApp();
    await request(app).post('/auth/register').send(applicant);
    const pending = await prisma.user.findUniqueOrThrow({ where: { email: applicant.email } });

    const patch = await request(app)
      .patch(`/admin/users/${pending.id}`)
      .set(await adminAuth())
      .send({ status: 'ACTIVE' });
    const login = await request(app).post('/auth/login').send(applicant);

    expect(patch.status).toBe(200);
    expect(patch.body.data.status).toBe('ACTIVE');
    expect(login.status).toBe(200);
  });

  it('rejecting a request makes login return 403 declined', async () => {
    const app = createApp();
    await request(app).post('/auth/register').send(applicant);
    const pending = await prisma.user.findUniqueOrThrow({ where: { email: applicant.email } });

    await request(app)
      .patch(`/admin/users/${pending.id}`)
      .set(await adminAuth())
      .send({ status: 'REJECTED' });
    const login = await request(app).post('/auth/login').send(applicant);

    expect(login.status).toBe(403);
    expect(login.body.error).toBe('Your access request was declined');
  });

  it('returns 404 for an unknown user id', async () => {
    const res = await request(createApp())
      .patch('/admin/users/00000000-0000-0000-0000-000000000000')
      .set(await adminAuth())
      .send({ status: 'ACTIVE' });

    expect(res.status).toBe(404);
  });

  it('refuses to change the demo account', async () => {
    const demo = await seedDemo();

    const res = await request(createApp())
      .patch(`/admin/users/${demo.id}`)
      .set(await adminAuth())
      .send({ status: 'REJECTED' });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('The demo account cannot be changed');
  });
});
