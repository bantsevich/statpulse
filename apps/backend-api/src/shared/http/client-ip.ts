import { timingSafeEqual } from 'crypto';
import { Request } from 'express';

export const PROXY_SECRET_HEADER = 'x-statpulse-proxy-secret';

function secretsMatch(provided: string, expected: string) {
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);

  return providedBuffer.length === expectedBuffer.length && timingSafeEqual(providedBuffer, expectedBuffer);
}

// The frontend proxy forwards the visitor's IP; trust it only when the shared secret proves the proxy sent it.
export function getClientIp(req: Request, proxySecret: string | undefined): string {
  const fallback = req.ip ?? 'unknown';
  const providedSecret = req.header(PROXY_SECRET_HEADER);
  const forwardedFor = req.header('x-forwarded-for');

  if (!proxySecret || !providedSecret || !forwardedFor || !secretsMatch(providedSecret, proxySecret)) {
    return fallback;
  }

  return forwardedFor.split(',')[0].trim() || fallback;
}
