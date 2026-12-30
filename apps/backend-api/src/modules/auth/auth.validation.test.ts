import { describe, expect, it } from 'vitest';
import { normalizeReason } from './auth.validation';

describe('normalizeReason', () => {
  it('returns undefined when no reason is given', () => {
    expect(normalizeReason(undefined)).toBeUndefined();
    expect(normalizeReason('   ')).toBeUndefined();
  });

  it('trims the reason', () => {
    expect(normalizeReason('  hiring for a backend role  ')).toBe('hiring for a backend role');
  });

  it('rejects reasons longer than 280 characters', () => {
    expect(() => normalizeReason('a'.repeat(281))).toThrow('reason must be at most 280 characters');
  });

  it('rejects non-string reasons', () => {
    expect(() => normalizeReason(42)).toThrow('reason must be a string');
  });
});
