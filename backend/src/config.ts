import dotenv from 'dotenv';

dotenv.config();

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`Missing required env variable: ${key}`);
  return value;
}

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  testnet: process.env.TESTNET !== 'false',
  // Kill-switch: only run the automated loop when PROD=true. Any other value
  // (unset, "false", etc.) keeps the API/read-only server alive but disables
  // every automated write to Binance / Supabase / Telegram.
  prod: process.env.PROD === 'true',

  supabase: {
    url: requireEnv('SUPABASE_URL'),
    serviceKey: requireEnv('SUPABASE_SERVICE_ROLE_KEY'),
  },

  exchange: {
    apiKey: requireEnv('BINANCE_API_KEY'),
    secret: requireEnv('BINANCE_SECRET'),
  },

  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    chatId: process.env.TELEGRAM_CHAT_ID || '',
  },
} as const;
