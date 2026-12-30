import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app';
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
