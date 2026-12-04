import { describe, expect, it } from 'vitest';
import type { SessionInfo, Snapshot } from '../main/types';
import { formatTokens, formatUntil, orderedSessions, stepSession } from './format';

const session = (id: string, projectPath: string): SessionInfo =>
  ({ id, projectPath, kind: 'shell', title: id, activity: 'idle', unseen: false });

describe('orderedSessions', () => {
  it('groups sessions by project order and keeps their start order', () => {
    const snapshot: Snapshot = {
      projects: [{ path: '/a', name: 'a' }, { path: '/b', name: 'b' }],
      sessions: [session('1', '/b'), session('2', '/a'), session('3', '/b'), session('4', '/a')],
      limits: {},
    };
    expect(orderedSessions(snapshot).map((s) => s.id)).toEqual(['2', '4', '1', '3']);
  });
});

describe('stepSession', () => {
  const list = [session('1', '/a'), session('2', '/a'), session('3', '/a')];
  it('wraps around in both directions', () => {
    expect(stepSession(list, '3', 1)).toBe('1');
    expect(stepSession(list, '1', -1)).toBe('3');
    expect(stepSession(list, '2', 1)).toBe('3');
  });
  it('starts at the first session and handles an empty list', () => {
    expect(stepSession(list, undefined, 1)).toBe('1');
    expect(stepSession([], '1', 1)).toBeUndefined();
  });
});

describe('formatUntil', () => {
  const now = Date.parse('2026-12-04T10:00:00Z');
  it('shows days, hours and minutes', () => {
    expect(formatUntil('2026-12-04T12:10:00Z', now)).toBe('2h 10m');
    expect(formatUntil('2026-12-04T12:00:00Z', now)).toBe('2h');
    expect(formatUntil('2026-12-07T14:00:00Z', now)).toBe('3d 4h');
    expect(formatUntil('2026-12-04T10:12:00Z', now)).toBe('12m');
  });
  it('is empty for unknown or past times', () => {
    expect(formatUntil(null, now)).toBe('');
    expect(formatUntil('2026-12-04T09:00:00Z', now)).toBe('');
    expect(formatUntil('later', now)).toBe('');
  });
});

describe('formatTokens', () => {
  it('rounds to thousands', () => {
    expect(formatTokens(46_800)).toBe('47k');
    expect(formatTokens(950)).toBe('950');
    expect(formatTokens(undefined)).toBe('');
  });
});
