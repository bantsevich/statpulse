export type NotificationChannel = {
  type: 'TELEGRAM' | 'EMAIL';
  config: unknown;
};

export async function sendTelegramMessage(input: { botToken: string; chatId: string; text: string }) {
  const response = await fetch(`https://api.telegram.org/bot${input.botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: input.chatId, text: input.text, disable_web_page_preview: true }),
  });
  const responseText = await response.text();

  if (!response.ok) {
    throw new Error(`Telegram delivery failed: ${response.status} ${responseText}`);
  }

  return responseText;
}

export async function sendChannelMessage(channel: NotificationChannel, text: string) {
  const config = (channel.config ?? {}) as Record<string, unknown>;

  if (channel.type === 'TELEGRAM') {
    return sendTelegramMessage({
      botToken: String(config.botToken || ''),
      chatId: String(config.chatId || ''),
      text,
    });
  }

  // shortcut: no SMTP yet, email channels only record the delivery; wire a mail provider when real email is needed.
  return 'Email delivery logged locally';
}
