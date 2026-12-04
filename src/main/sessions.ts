import type { SessionKind } from './types';

export type { SessionKind };

export interface PtyLike {
  onData(callback: (data: string) => void): void;
  onExit(callback: (event: { exitCode: number }) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

interface SessionOptions {
  cwd: string;
  cols: number;
  rows: number;
}

type Spawn = (
  file: string,
  args: string[],
  options: SessionOptions & { env: NodeJS.ProcessEnv },
) => PtyLike;

interface SessionEvents {
  onData(id: string, data: string): void;
  onExit(id: string, exitCode: number): void;
}

export interface CreateOptions extends SessionOptions {
  kind: SessionKind;
  /** Extra arguments for claude or codex. */
  args?: string[];
  /** Extra environment variables for the process. */
  env?: Record<string, string>;
}

/** Quotes a word for a POSIX shell command line. */
export function shellQuote(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}

/**
 * Variables a parent Claude Code or Codex session sets for its own children. Inherited, they would make a
 * new session think it runs inside another one (e.g. Claude Code turns off session saving).
 */
const PARENT_SESSION_VARS = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_(ENTRYPOINT|EXECPATH|SESSION_.*|CHILD_.*|MESSAGING_.*|SSE_PORT)|CODEX_(SANDBOX.*|THREAD_ID|MANAGED_BY_.*))$/;

export function withoutParentSession(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !PARENT_SESSION_VARS.test(key)));
}

export function commandFor(
  kind: SessionKind,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  args: string[] = [],
): [file: string, args: string[]] {
  const shell = platform === 'win32'
    ? env.COMSPEC || 'powershell.exe'
    : env.SHELL || '/bin/zsh';

  if (platform === 'win32') return kind === 'shell' ? [shell, []] : [kind, args];
  // Login shell like Terminal.app; -i also reads .zshrc/.bashrc, where many PATH entries live.
  if (kind === 'shell') return [shell, ['-l']];
  return [shell, ['-ilc', ['exec', kind, ...args].map(shellQuote).join(' ')]];
}

export class SessionManager {
  private readonly sessions = new Map<string, PtyLike>();
  private nextId = 1;

  constructor(
    private readonly spawn: Spawn,
    private readonly events: SessionEvents,
    private readonly baseEnv: NodeJS.ProcessEnv = process.env,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  /** The id the next session will get, so callers can put it into the session's environment. */
  peekId(): string {
    return String(this.nextId);
  }

  create({ kind, args, env: extraEnv, ...options }: CreateOptions): string {
    const [file, commandArgs] = commandFor(kind, this.baseEnv, this.platform, args);
    const env = { ...withoutParentSession(this.baseEnv), ...extraEnv, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
    const pty = this.spawn(file, commandArgs, { ...options, env });
    const id = String(this.nextId++);
    this.sessions.set(id, pty);

    pty.onData((data) => {
      if (this.sessions.has(id)) this.events.onData(id, data);
    });
    pty.onExit(({ exitCode }) => {
      if (!this.sessions.delete(id)) return;
      this.events.onExit(id, exitCode);
    });
    return id;
  }

  has(id: string): boolean {
    return this.sessions.has(id);
  }

  write(id: string, data: string): void {
    this.sessions.get(id)?.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    this.sessions.get(id)?.resize(Math.max(1, cols), Math.max(1, rows));
  }

  kill(id: string): void {
    const pty = this.sessions.get(id);
    this.sessions.delete(id);
    pty?.kill();
  }

  killAll(): void {
    for (const id of [...this.sessions.keys()]) this.kill(id);
  }
}
