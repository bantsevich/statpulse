import { Writable } from 'stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from './logger';

describe('createLogger', () => {
  it('redacts credentials from logged request headers', () => {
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
