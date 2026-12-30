import { describe, expect, it } from 'vitest';
import { buildStatusBar, computeUptime } from './uptime';

const at = (iso: string) => new Date(iso);

describe('computeUptime', () => {
  it('weights availability by the number of checks', () => {
    expect(
      computeUptime([
        { bucketStart: at('2026-12-30T10:00:00Z'), checkCount: 3, availability: 1 },
        { bucketStart: at('2026-12-30T10:05:00Z'), checkCount: 1, availability: 0 },
      ]),
    ).toBe(0.75);
  });

  it('rounds to 4 decimals', () => {
    expect(computeUptime([{ bucketStart: at('2026-12-30T10:00:00Z'), checkCount: 3, availability: 2 / 3 }])).toBe(
      0.6667,
    );
  });

  it('is null without checks', () => {
    expect(computeUptime([])).toBeNull();
  });
});

describe('buildStatusBar', () => {
  const now = at('2026-12-30T12:34:00Z');

  it('returns 24 hourly segments ordered oldest to newest, the last one starting at the current hour', () => {
    const bar = buildStatusBar([], now);

    expect(bar).toHaveLength(24);
    expect(bar[0].start).toBe('2026-12-29T13:00:00.000Z');
    expect(bar[23].start).toBe('2026-12-30T12:00:00.000Z');
  });

  it('marks hours without checks as null', () => {
    expect(buildStatusBar([], now).every((segment) => segment.availability === null)).toBe(true);
  });

  it('combines the 5-minute buckets of an hour by check count', () => {
    const bar = buildStatusBar(
      [
        { bucketStart: at('2026-12-30T12:00:00Z'), checkCount: 1, availability: 0 },
        { bucketStart: at('2026-12-30T12:30:00Z'), checkCount: 1, availability: 1 },
        { bucketStart: at('2026-12-30T11:55:00Z'), checkCount: 2, availability: 1 },
      ],
      now,
    );

    expect(bar[23].availability).toBe(0.5);
    expect(bar[22].availability).toBe(1);
  });
});
