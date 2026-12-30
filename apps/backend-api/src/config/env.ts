function requireEnv(name: string) {
  const value = process.env[name];

  if (!value) {
    throw new Error(`${name} is required`);
  }

  return value;
}

export const env = {
  port: Number(process.env.PORT || process.env.API_PORT || 3001),
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  jwtSecret: requireEnv('JWT_SECRET'),
  corsOrigins: (process.env.CORS_ORIGIN || 'http://localhost:3000').split(',').map((origin) => origin.trim()),
  proxySecret: process.env.PROXY_SECRET || undefined,
  maxMonitorsPerUser: Number(process.env.MAX_MONITORS_PER_USER || 10),
  maxPendingRegistrations: Number(process.env.MAX_PENDING_REGISTRATIONS || 50),
  adminTelegramBotToken: process.env.ADMIN_TELEGRAM_BOT_TOKEN || undefined,
  adminTelegramChatId: process.env.ADMIN_TELEGRAM_CHAT_ID || undefined,
  demoUserEmail: process.env.DEMO_USER_EMAIL || 'demo@statpulse.dev',
};
