import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { seedDemo } from '../../scripts/seed-demo';
import { prisma } from '@statpulse/database';
import { createActiveUser } from '../../test/auth';
import { resetDatabase } from '../../test/db';

const BOT_TOKEN = '123456:secret-bot-token';

describe('alert channels', () => {
  beforeEach(resetDatabase);

  it('never includes botToken in responses', async () => {
    const app = createApp();
    const { token } = await createActiveUser();
    const auth = { Authorization: `Bearer ${token}` };

    const created = await request(app)
      .post('/alert-channels')
      .set(auth)
      .send({ type: 'TELEGRAM', name: 'Ops', config: { botToken: BOT_TOKEN, chatId: '42' } });
    const listed = await request(app).get('/alert-channels').set(auth);

    expect(created.status).toBe(201);
    expect(JSON.stringify(created.body)).not.toContain(BOT_TOKEN);
    expect(JSON.stringify(listed.body)).not.toContain(BOT_TOKEN);
    expect(listed.body.data[0].config.botTokenConfigured).toBe(true);
  });
});

describe('alert channel test-send', () => {
  beforeEach(resetDatabase);

  async function emailChannel(token: string) {
    const res = await request(createApp())
      .post('/alert-channels')
      .set('Authorization', `Bearer ${token}`)
      .send({ type: 'EMAIL', name: 'Inbox', config: { email: 'ops@example.com' } });
    return res.body.data.id as string;
  }

  it('sends a test message through an EMAIL channel', async () => {
    const { token } = await createActiveUser();
    const id = await emailChannel(token);

    const res = await request(createApp()).post(`/alert-channels/${id}/test`).set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'SENT', providerResponse: 'Email delivery logged locally' });
  });

  it("returns 404 for another user's channel", async () => {
    const owner = await createActiveUser();
    const stranger = await createActiveUser();
    const id = await emailChannel(owner.token);

    const res = await request(createApp())
      .post(`/alert-channels/${id}/test`)
      .set('Authorization', `Bearer ${stranger.token}`);

    expect(res.status).toBe(404);
  });

  it('refuses test-send for the demo user', async () => {
    const demo = await seedDemo();
    const channel = await prisma.alertChannel.findFirstOrThrow({ where: { userId: demo.id } });
    const login = await request(createApp()).post('/auth/demo');

    const res = await request(createApp())
      .post(`/alert-channels/${channel.id}/test`)
      .set('Authorization', `Bearer ${login.body.data.token}`);

    expect(res.status).toBe(403);
  });
});
