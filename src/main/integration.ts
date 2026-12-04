// How the app learns what a CLI is doing without touching the user's config files:
// Claude Code gets extra hooks and a pass-through status line via --settings, Codex gets `notify` via -c.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shellQuote } from './sessions';

/** Environment variables the app puts into every claude/codex process. */
export const ENV = {
  port: 'SIMPLETERMINALS_PORT',
  token: 'SIMPLETERMINALS_TOKEN',
  session: 'SIMPLETERMINALS_SESSION',
  statusLine: 'SIMPLETERMINALS_STATUSLINE',
} as const;

export type ClaudeEvent = 'status' | 'prompt' | 'tool' | 'stop' | 'notification';

/** A shell command that sends its stdin to the app; it never fails the hook. */
export function postCommand(event: ClaudeEvent): string {
  return `curl -s -m 2 -X POST -H "Authorization: Bearer $${ENV.token}" --data-binary @- `
    + `"http://127.0.0.1:$${ENV.port}/claude/${event}?session=$${ENV.session}" >/dev/null 2>&1 || true`;
}

/**
 * The status line wrapper: forwards Claude Code's status JSON to the app in the background,
 * then runs the user's own status line command (if any) so the terminal looks as usual.
 */
export function statusLineScript(): string {
  return [
    '#!/bin/sh',
    'in=$(cat)',
    `printf '%s' "$in" | ${postCommand('status').replace(' || true', '')} &`,
    `[ -n "$${ENV.statusLine}" ] && printf '%s' "$in" | sh -c "$${ENV.statusLine}"`,
    'exit 0',
    '',
  ].join('\n');
}

export interface UserStatusLine {
  command: string;
  padding?: number;
}

function readStatusLine(path: string): UserStatusLine | null | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || !('statusLine' in parsed)) return undefined;
  const line = (parsed as { statusLine: unknown }).statusLine;
  if (line === null) return null;
  if (typeof line !== 'object' || typeof (line as { command?: unknown }).command !== 'string') return undefined;
  const { command, padding } = line as { command: string; padding?: unknown };
  return { command, ...(typeof padding === 'number' ? { padding } : {}) };
}

/** The status line the user configured, with project settings overriding user settings like Claude Code does. */
export function userStatusLine(claudeDir: string, cwd: string): UserStatusLine | undefined {
  let found: UserStatusLine | undefined;
  for (const path of [
    join(claudeDir, 'settings.json'),
    join(cwd, '.claude', 'settings.json'),
    join(cwd, '.claude', 'settings.local.json'),
  ]) {
    const line = readStatusLine(path);
    if (line !== undefined) found = line ?? undefined;
  }
  return found;
}

/** Settings passed with --settings. Hooks add to the user's own hooks; the status line replaces theirs and calls it. */
export function claudeSettings(statusLinePath: string, padding?: number): object {
  const hook = (event: ClaudeEvent) => [{ hooks: [{ type: 'command', command: postCommand(event), async: true }] }];
  return {
    hooks: {
      UserPromptSubmit: hook('prompt'),
      PostToolUse: hook('tool'),
      Stop: hook('stop'),
      Notification: hook('notification'),
    },
    statusLine: { type: 'command', command: shellQuote(statusLinePath), ...(padding !== undefined ? { padding } : {}) },
  };
}

/** Codex calls `notify` with the event JSON as last argument; curl sends it as the request body. */
export function codexArgs(port: number, token: string, sessionId: string): string[] {
  const notify = [
    'curl', '-s', '-m', '2', '-X', 'POST',
    '-H', `Authorization: Bearer ${token}`,
    `http://127.0.0.1:${port}/codex/notify?session=${sessionId}`,
    '--data-binary',
  ];
  // A JSON array of strings is also a valid TOML array.
  return ['-c', `notify=${JSON.stringify(notify)}`];
}
