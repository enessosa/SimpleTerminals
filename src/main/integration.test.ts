import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeSettings, codexArgs, postCommand, statusLineScript, userStatusLine } from './integration';

describe('claudeSettings', () => {
  it('adds async hooks for the events the panel shows and a quoted status line', () => {
    const settings = claudeSettings('/Users/me/Library/Application Support/SimpleTerminals/run/statusline.sh', 0) as {
      hooks: Record<string, { hooks: { command: string; async: boolean }[] }[]>;
      statusLine: { command: string; padding: number };
    };
    expect(Object.keys(settings.hooks)).toEqual(['UserPromptSubmit', 'PostToolUse', 'Stop', 'Notification']);
    expect(settings.hooks.Stop[0].hooks[0]).toMatchObject({ async: true, command: postCommand('stop') });
    expect(settings.statusLine).toEqual({
      type: 'command',
      command: `'/Users/me/Library/Application Support/SimpleTerminals/run/statusline.sh'`,
      padding: 0,
    });
  });

  it('posts to the app with the token from the environment and never fails', () => {
    const command = postCommand('prompt');
    expect(command).toContain('Authorization: Bearer $SIMPLETERMINALS_TOKEN');
    expect(command).toContain('/claude/prompt?session=$SIMPLETERMINALS_SESSION');
    expect(command.endsWith('|| true')).toBe(true);
  });
});

describe('statusLineScript', () => {
  it('runs the user status line with the same input', () => {
    const dir = mkdtempSync(join(tmpdir(), 'st-status-'));
    const script = join(dir, 'statusline.sh');
    writeFileSync(script, statusLineScript(), { mode: 0o755 });
    const output = execFileSync(script, {
      input: '{"model":{"display_name":"Opus"}}',
      // Port 9 (discard) on localhost: the background post fails quietly.
      env: { ...process.env, SIMPLETERMINALS_PORT: '9', SIMPLETERMINALS_TOKEN: 't', SIMPLETERMINALS_SESSION: '1', SIMPLETERMINALS_STATUSLINE: 'cat; printf " ok"' },
    }).toString();
    expect(output).toBe('{"model":{"display_name":"Opus"}} ok');
  });

  it('prints nothing when the user has no status line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'st-status-'));
    const script = join(dir, 'statusline.sh');
    writeFileSync(script, statusLineScript(), { mode: 0o755 });
    const output = execFileSync(script, { input: '{}', env: { ...process.env, SIMPLETERMINALS_PORT: '9', SIMPLETERMINALS_STATUSLINE: '' } });
    expect(output.toString()).toBe('');
  });
});

describe('userStatusLine', () => {
  it('lets project settings override user settings and null remove the line', () => {
    const root = mkdtempSync(join(tmpdir(), 'st-settings-'));
    const claudeDir = join(root, 'home', '.claude');
    const project = join(root, 'project');
    mkdirSync(claudeDir, { recursive: true });
    mkdirSync(join(project, '.claude'), { recursive: true });
    writeFileSync(join(claudeDir, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: '~/line.sh', padding: 0 } }));
    expect(userStatusLine(claudeDir, project)).toEqual({ command: '~/line.sh', padding: 0 });

    writeFileSync(join(project, '.claude', 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: './project.sh' } }));
    expect(userStatusLine(claudeDir, project)).toEqual({ command: './project.sh' });

    writeFileSync(join(project, '.claude', 'settings.local.json'), JSON.stringify({ statusLine: null }));
    expect(userStatusLine(claudeDir, project)).toBeUndefined();
  });

  it('ignores missing and broken files', () => {
    const root = mkdtempSync(join(tmpdir(), 'st-settings-'));
    writeFileSync(join(root, 'settings.json'), '{ broken');
    expect(userStatusLine(root, join(root, 'nowhere'))).toBeUndefined();
  });
});

describe('codexArgs', () => {
  it('sets notify to a curl call that takes the event JSON as body', () => {
    const [flag, value] = codexArgs(4321, 'secret', '7');
    expect(flag).toBe('-c');
    expect(value.startsWith('notify=')).toBe(true);
    const notify = JSON.parse(value.slice('notify='.length)) as string[];
    expect(notify[0]).toBe('curl');
    expect(notify).toContain('Authorization: Bearer secret');
    expect(notify).toContain('http://127.0.0.1:4321/codex/notify?session=7');
    expect(notify.at(-1)).toBe('--data-binary');
  });
});
