import { describe, expect, it } from 'vitest';
import { normalizeStatusChange, normalizeUserStatusFilter } from './admin.validation';

describe('normalizeUserStatusFilter', () => {
  it('defaults to PENDING', () => {
    expect(normalizeUserStatusFilter(undefined)).toBe('PENDING');
  });

  it('accepts known statuses', () => {
    expect(normalizeUserStatusFilter('REJECTED')).toBe('REJECTED');
  });

  it('rejects unknown statuses', () => {
    expect(() => normalizeUserStatusFilter('BANNED')).toThrow('status must be one of PENDING, ACTIVE, REJECTED');
  });
});

describe('normalizeStatusChange', () => {
  it('accepts ACTIVE and REJECTED', () => {
    expect(normalizeStatusChange('ACTIVE')).toBe('ACTIVE');
    expect(normalizeStatusChange('REJECTED')).toBe('REJECTED');
  });

  it('rejects moving a user back to PENDING', () => {
    expect(() => normalizeStatusChange('PENDING')).toThrow('status must be ACTIVE or REJECTED');
  });
});
