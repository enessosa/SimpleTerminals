import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codexHome, codexThreadStatus, findRollout, parseClaudeStatus, parseCodexRollout, readTail, toIso } from './status';

const now = new Date('2026-12-04T10:00:00.000Z');

describe('toIso', () => {
  it('reads epoch seconds, epoch milliseconds and ISO strings', () => {
    expect(toIso(1_780_000_000)).toBe(new Date(1_780_000_000_000).toISOString());
    expect(toIso(1_780_000_000_000)).toBe(new Date(1_780_000_000_000).toISOString());
    expect(toIso('2026-12-04T12:00:00Z')).toBe('2026-12-04T12:00:00.000Z');
    expect(toIso('soon')).toBeNull();
    expect(toIso(0)).toBeNull();
    expect(toIso(undefined)).toBeNull();
  });
});

describe('parseClaudeStatus', () => {
  it('reads context, model and plan limits from the status line JSON', () => {
    const status = parseClaudeStatus({
      model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' },
      context_window: { used_percentage: 23.4, total_input_tokens: 46_800, context_window_size: 200_000 },
      rate_limits: {
        five_hour: { used_percentage: 41, resets_at: 1_780_000_000 },
        seven_day: { used_percentage: 120, resets_at: null },
      },
    }, now);
    expect(status).toEqual({
      contextPercent: 23.4,
      contextTokens: 46_800,
      model: 'Opus 5.5',
      limits: {
        fiveHour: { usedPercent: 41, resetsAt: new Date(1_780_000_000_000).toISOString() },
        sevenDay: { usedPercent: 100, resetsAt: null },
        observedAt: now.toISOString(),
      },
    });
  });

  it('ignores missing or malformed fields', () => {
    expect(parseClaudeStatus(null)).toEqual({});
    expect(parseClaudeStatus({ context_window: { used_percentage: 'a lot' }, rate_limits: null, model: 'x' })).toEqual({});
  });
});

const rolloutLines = [
  JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }),
  'not json',
  JSON.stringify({
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: { last_token_usage: { total_tokens: 47_500 }, model_context_window: 475_000 },
      rate_limits: { primary: { used_percent: 9, resets_at: 1_780_000_000 }, secondary: { used_percent: 1 } },
    },
  }),
];

describe('parseCodexRollout', () => {
  it('reads the newest context, limits and model', () => {
    expect(parseCodexRollout(rolloutLines.join('\n'), now)).toEqual({
      model: 'gpt-6.2-sol',
      contextTokens: 47_500,
      contextPercent: 10,
      limits: {
        fiveHour: { usedPercent: 9, resetsAt: new Date(1_780_000_000_000).toISOString() },
        sevenDay: { usedPercent: 1, resetsAt: null },
        observedAt: now.toISOString(),
      },
    });
  });

  it('returns nothing for unrelated lines', () => {
    expect(parseCodexRollout('{"type":"event_msg","payload":{"type":"agent_message"}}')).toEqual({});
  });
});

describe('Codex session files', () => {
  function home() {
    const root = mkdtempSync(join(tmpdir(), 'st-codex-'));
    const day = join(root, 'sessions', '2026', '12', '04');
    mkdirSync(day, { recursive: true });
    mkdirSync(join(root, 'sessions', '2026', '11', '30'), { recursive: true });
    const file = join(day, 'rollout-2026-12-04T10-00-00-thread-1.jsonl');
    writeFileSync(file, rolloutLines.join('\n'));
    return { root, file };
  }

  it('finds the file of a thread and reads its status', async () => {
    const { root, file } = home();
    expect(await findRollout(join(root, 'sessions'), 'thread-1')).toBe(file);
    expect(await findRollout(join(root, 'sessions'), 'thread-2')).toBeUndefined();
    expect((await codexThreadStatus({ CODEX_HOME: root }, 'thread-1')).contextPercent).toBe(10);
    expect(await codexThreadStatus({ CODEX_HOME: root }, '../etc')).toEqual({});
  });

  it('reads only the end of large files and drops the cut line', async () => {
    const { file } = home();
    writeFileSync(file, `${'x'.repeat(100)}\nsecond\nthird`);
    expect(await readTail(file, 12)).toBe('third');
  });

  it('uses CODEX_HOME or ~/.codex', () => {
    expect(codexHome({ CODEX_HOME: '/custom' })).toBe('/custom');
    expect(codexHome({}, '/home/me')).toBe(join('/home/me', '.codex'));
  });
});
