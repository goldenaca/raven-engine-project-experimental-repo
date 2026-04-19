import { config } from '../config';
import { createChildLogger } from '../utils/logger';

const log = createChildLogger('notifications:telegram');

const TELEGRAM_API_BASE = 'https://api.telegram.org/bot';

export async function notify(message: string): Promise<void> {
  const { botToken, chatId } = config.telegram;

  if (!botToken || !chatId) {
    log.debug({ message }, 'Telegram not configured, skipping notification');
    return;
  }

  try {
    const url = `${TELEGRAM_API_BASE}${botToken}/sendMessage`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: 'HTML',
      }),
    });

    if (!response.ok) {
      log.warn({ status: response.status, message }, 'Telegram API error');
    }
  } catch (error) {
    log.warn({ error: (error as Error).message }, 'Failed to send Telegram notification');
  }
}
