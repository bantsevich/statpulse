import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendChannelMessage, sendTelegramMessage } from './index';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sendTelegramMessage', () => {
  it('posts the message to the Telegram Bot API', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await sendTelegramMessage({ botToken: 'abc', chatId: '42', text: 'hello' });

    expect(result).toBe('{"ok":true}');
    expect(fetchMock).toHaveBeenCalledWith('https://api.telegram.org/botabc/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: '42', text: 'hello', disable_web_page_preview: true }),
    });
  });

  it('rejects with the status when Telegram answers with an error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Unauthorized', { status: 401 })));

    await expect(sendTelegramMessage({ botToken: 'bad', chatId: '42', text: 'hello' })).rejects.toThrow(
      'Telegram delivery failed: 401 Unauthorized',
    );
  });
});

describe('sendChannelMessage', () => {
  it('logs EMAIL deliveries locally without calling fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await sendChannelMessage({ type: 'EMAIL', config: { email: 'ops@example.com' } }, 'hello');

    expect(result).toBe('Email delivery logged locally');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends TELEGRAM channels through the Bot API using the channel config', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await sendChannelMessage({ type: 'TELEGRAM', config: { botToken: 't', chatId: 'c' } }, 'hello');

    expect(fetchMock.mock.calls[0][0]).toBe('https://api.telegram.org/bott/sendMessage');
  });
});
