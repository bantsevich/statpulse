import { describe, expect, it } from 'vitest';
import { checkReadiness } from './readiness';

describe('checkReadiness', () => {
  it('is ready when every check resolves', async () => {
    const result = await checkReadiness({
      db: async () => 1,
      redis: async () => 'PONG',
    });

    expect(result).toEqual({ ready: true, checks: { db: 'ok', redis: 'ok' } });
  });

  it('is not ready and marks the failing check when one rejects', async () => {
    const result = await checkReadiness({
      db: async () => 1,
      redis: async () => {
        throw new Error('connection refused');
      },
    });

    expect(result).toEqual({ ready: false, checks: { db: 'ok', redis: 'fail' } });
  });
});
