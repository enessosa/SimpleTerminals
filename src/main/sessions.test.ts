import { describe, expect, it, vi } from 'vitest';
import { commandFor, SessionManager, winQuote, withoutParentSession, type PtyLike, type SessionKind } from './sessions';

class FakePty implements PtyLike {
  private dataListener?: (data: string) => void;
  private exitListener?: (event: { exitCode: number }) => void;
  readonly write = vi.fn<(data: string) => void>();
  readonly resize = vi.fn<(cols: number, rows: number) => void>();
  readonly kill = vi.fn<() => void>();

  onData(callback: (data: string) => void): void {
    this.dataListener = callback;
  }

  onExit(callback: (event: { exitCode: number }) => void): void {
    this.exitListener = callback;
  }

  emitData(data: string): void {
    this.dataListener?.(data);
  }

  emitExit(exitCode: number): void {
    this.exitListener?.({ exitCode });
  }
}

const options = { kind: 'shell', cwd: '/work', cols: 80, rows: 24 } as const;

function setup() {
  const ptys: FakePty[] = [];
  const spawn = vi.fn<ConstructorParameters<typeof SessionManager>[0]>(() => {
    const pty = new FakePty();
    ptys.push(pty);
    return pty;
  });
  const events = { onData: vi.fn(), onExit: vi.fn() };
  return { manager: new SessionManager(spawn, events), spawn, ptys, events };
}

describe('SessionManager', () => {
  it('creates a PTY and forwards raw terminal data in both directions', () => {
    const { manager, spawn, ptys, events } = setup();
    const id = manager.create(options);
    const [file, args] = commandFor('shell', process.env, process.platform);
    expect(typeof id).toBe('string');
    expect(spawn).toHaveBeenCalledWith(file, args, {
      cwd: '/work',
      cols: 80,
      rows: 24,
      env: { ...withoutParentSession(process.env), TERM: 'xterm-256color', COLORTERM: 'truecolor' },
    });
    expect(spawn.mock.calls[0][2].env).not.toBe(process.env);

    manager.write(id, '\x1b[Z\x1b\x03');
    expect(ptys[0].write).toHaveBeenCalledWith('\x1b[Z\x1b\x03');
    ptys[0].emitData('\x1b[32mready\x1b[0m');
    expect(events.onData).toHaveBeenCalledWith(id, '\x1b[32mready\x1b[0m');
  });

  it('resizes a session and clamps each dimension to at least one', () => {
    const { manager, ptys } = setup();
    const id = manager.create(options);
    manager.resize(id, 120, 40);
    manager.resize(id, 0, 40);
    manager.resize(id, 120, -5);
    expect(ptys[0].resize.mock.calls).toEqual([[120, 40], [1, 40], [120, 1]]);
  });

  it('kills a session once and stays silent about its exit', () => {
    const { manager, ptys, events } = setup();
    const id = manager.create(options);
    manager.kill(id);
    manager.kill(id);
    manager.write(id, 'ignored');
    ptys[0].emitExit(129);

    expect(ptys[0].kill).toHaveBeenCalledTimes(1);
    expect(ptys[0].write).not.toHaveBeenCalled();
    expect(events.onExit).not.toHaveBeenCalled();
  });

  it('reports a natural exit and removes the session', () => {
    const { manager, ptys, events } = setup();
    const id = manager.create(options);
    ptys[0].emitExit(7);
    manager.write(id, 'ignored');
    manager.resize(id, 100, 30);
    manager.kill(id);

    expect(events.onExit).toHaveBeenCalledExactlyOnceWith(id, 7);
    expect(ptys[0].write).not.toHaveBeenCalled();
    expect(ptys[0].resize).not.toHaveBeenCalled();
    expect(ptys[0].kill).not.toHaveBeenCalled();
  });

  it('ignores unknown IDs', () => {
    const { manager, ptys } = setup();
    manager.create(options);
    manager.write('unknown', 'ignored');
    manager.resize('unknown', 100, 30);
    manager.kill('unknown');

    expect(ptys[0].write).not.toHaveBeenCalled();
    expect(ptys[0].resize).not.toHaveBeenCalled();
    expect(ptys[0].kill).not.toHaveBeenCalled();
  });

  it('kills all live sessions and leaves exited sessions alone', () => {
    const { manager, ptys } = setup();
    const ids = [manager.create(options), manager.create(options), manager.create(options)];
    expect(new Set(ids).size).toBe(3);
    ptys[1].emitExit(0);

    manager.killAll();
    manager.killAll();
    expect(ptys[0].kill).toHaveBeenCalledTimes(1);
    expect(ptys[1].kill).not.toHaveBeenCalled();
    expect(ptys[2].kill).toHaveBeenCalledTimes(1);
  });
});

describe('commandFor', () => {
  it.each(['darwin', 'linux'] as const)('uses SHELL and falls back to zsh on %s', (platform) => {
    expect(commandFor('shell', { SHELL: '/bin/bash' }, platform)).toEqual(['/bin/bash', ['-l']]);
    expect(commandFor('shell', {}, platform)).toEqual(['/bin/zsh', ['-l']]);
  });

  it('uses PowerShell on Windows, not COMSPEC (cmd.exe has no ls)', () => {
    expect(commandFor('shell', { COMSPEC: 'C:\\Windows\\system32\\cmd.exe' }, 'win32')).toEqual(['powershell.exe', ['-NoLogo']]);
  });

  it.each<SessionKind>(['claude', 'codex'])('starts %s through a login shell on macOS and Linux', (kind) => {
    expect(commandFor(kind, { SHELL: '/bin/bash' }, 'darwin')).toEqual(['/bin/bash', ['-ilc', `exec ${kind}`]]);
    expect(commandFor(kind, {}, 'linux')).toEqual(['/bin/zsh', ['-ilc', `exec ${kind}`]]);
  });

  const winEnv = { Path: 'C:\\Users\\me\\.local\\bin;C:\\Users\\me\\AppData\\Roaming\\npm', PATHEXT: '.COM;.EXE;.BAT;.CMD', ComSpec: 'C:\\Windows\\system32\\cmd.exe' };
  const files = new Set(['C:\\Users\\me\\.local\\bin\\claude.exe', 'C:\\Users\\me\\AppData\\Roaming\\npm\\codex', 'C:\\Users\\me\\AppData\\Roaming\\npm\\codex.cmd']);
  const exists = (path: string) => files.has(path);

  it('starts an .exe on Windows by its full path, found with PATHEXT', () => {
    expect(commandFor('claude', winEnv, 'win32', ['--settings', 'C:\\run dir\\s.json'], exists))
      .toEqual(['C:\\Users\\me\\.local\\bin\\claude.exe', ['--settings', 'C:\\run dir\\s.json']]);
  });

  it('starts a .cmd shim on Windows through cmd.exe and skips the extensionless shell script', () => {
    expect(commandFor('codex', winEnv, 'win32', ['-c', 'notify=["curl","-s"]'], exists)).toEqual([
      'C:\\Windows\\system32\\cmd.exe',
      '/d /s /c "C:\\Users\\me\\AppData\\Roaming\\npm\\codex.cmd -c "notify=[\\"curl\\",\\"-s\\"]""',
    ]);
  });

  it('throws on Windows when the command is not installed', () => {
    expect(() => commandFor('codex', { Path: 'C:\\empty' }, 'win32', [], () => false)).toThrow('codex was not found on PATH');
  });
});

describe('winQuote', () => {
  it('leaves plain words alone and quotes spaces, quotes and trailing backslashes', () => {
    expect(winQuote('--settings')).toBe('--settings');
    expect(winQuote('')).toBe('""');
    expect(winQuote('C:\\a b\\')).toBe('"C:\\a b\\\\"');
    expect(winQuote('say "hi"')).toBe('"say \\"hi\\""');
  });
});

describe('withoutParentSession', () => {
  it('drops markers of a parent Claude Code or Codex session and keeps user settings', () => {
    expect(withoutParentSession({
      PATH: '/bin',
      CLAUDECODE: '1',
      CLAUDE_CODE_CHILD_SESSION: '1',
      CLAUDE_CODE_SESSION_ID: 'x',
      CLAUDE_CODE_ENTRYPOINT: 'cli',
      CLAUDE_CODE_USE_BEDROCK: '1',
      CLAUDE_CONFIG_DIR: '/c',
      CODEX_SANDBOX: 'seatbelt',
      CODEX_HOME: '/h',
    })).toEqual({ PATH: '/bin', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CONFIG_DIR: '/c', CODEX_HOME: '/h' });
  });

  it('is applied to every session', () => {
    const spawn = vi.fn<ConstructorParameters<typeof SessionManager>[0]>(() => new FakePty());
    const manager = new SessionManager(spawn, { onData: vi.fn(), onExit: vi.fn() }, { PATH: '/bin', CLAUDECODE: '1' }, 'darwin');
    manager.create({ ...options, env: { EXTRA: 'x' } });
    expect(spawn.mock.calls[0][2].env).toEqual({ PATH: '/bin', EXTRA: 'x', TERM: 'xterm-256color', COLORTERM: 'truecolor' });
  });
});
