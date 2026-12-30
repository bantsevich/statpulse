import pino, { DestinationStream } from 'pino';

// Request logs include headers: never write tokens, cookies or the proxy secret.
const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-statpulse-proxy-secret"]',
  'res.headers["set-cookie"]',
];

export function createLogger(destination?: DestinationStream) {
  return pino({ level: process.env.LOG_LEVEL || 'info', redact: REDACTED_PATHS }, destination);
}

export const logger = createLogger();
