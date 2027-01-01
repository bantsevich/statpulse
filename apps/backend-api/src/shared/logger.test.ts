import { Writable } from 'stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from './logger';

describe('createLogger', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('redacts credentials from logged request headers', () => {
    // CI sets LOG_LEVEL=silent; this test needs the logger to actually write.
    vi.stubEnv('LOG_LEVEL', 'info');
    const lines: string[] = [];
    const destination = new Writable({
      write(chunk, _encoding, done) {
        lines.push(chunk.toString());
        done();
      },
    });

    createLogger(destination).info(
      {
        req: {
          headers: {
            authorization: 'Bearer secret-jwt',
            cookie: 'session=abc',
            'x-statpulse-proxy-secret': 'shared-value-123',
            'user-agent': 'test',
          },
        },
      },
      'request completed',
    );

    expect(lines.join('')).not.toMatch(/secret-jwt|session=abc|shared-value-123/);
    expect(lines.join('')).toContain('"user-agent":"test"');
  });
});
