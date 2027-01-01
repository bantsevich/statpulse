import { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { getClientIp, PROXY_SECRET_HEADER } from './client-ip';

function fakeRequest(headers: Record<string, string>, ip = '198.51.100.1') {
  return { ip, header: (name: string) => headers[name.toLowerCase()] } as unknown as Request;
}

describe('getClientIp', () => {
  it('uses the first X-Forwarded-For address when the proxy secret matches', () => {
    const req = fakeRequest({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1', [PROXY_SECRET_HEADER]: 's3cret' });

    expect(getClientIp(req, 's3cret')).toBe('203.0.113.7');
  });

  it('ignores X-Forwarded-For without the proxy secret', () => {
    const req = fakeRequest({ 'x-forwarded-for': '203.0.113.7' });

    expect(getClientIp(req, 's3cret')).toBe('198.51.100.1');
  });

  it('ignores X-Forwarded-For with a wrong proxy secret', () => {
    const req = fakeRequest({ 'x-forwarded-for': '203.0.113.7', [PROXY_SECRET_HEADER]: 'guess' });

    expect(getClientIp(req, 's3cret')).toBe('198.51.100.1');
  });

  it('ignores X-Forwarded-For when PROXY_SECRET is unset', () => {
    const req = fakeRequest({ 'x-forwarded-for': '203.0.113.7', [PROXY_SECRET_HEADER]: '' });

    expect(getClientIp(req, undefined)).toBe('198.51.100.1');
  });
});
