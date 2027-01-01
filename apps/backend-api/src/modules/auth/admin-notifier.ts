import { sendTelegramMessage } from '@statpulse/notifications';
import { env } from '../../config/env';
import { logger } from '../../shared/logger';

// Best effort: a failed notification must never fail the request that triggered it.
export async function notifyAdmin(text: string) {
  const { adminTelegramBotToken: botToken, adminTelegramChatId: chatId } = env;

  if (!botToken || !chatId) {
    logger.info({ adminNotification: text }, 'Admin notification (Telegram not configured)');
    return;
  }

  try {
    await sendTelegramMessage({ botToken, chatId, text });
  } catch (error) {
    logger.error({ err: error }, 'Failed to send admin notification');
  }
}
