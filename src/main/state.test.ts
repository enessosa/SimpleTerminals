import { describe, expect, it, vi } from 'vitest';
import { AppState } from './state';

function setup(projects = [{ path: '/work/app', name: 'app' }]) {
  const onChange = vi.fn();
  const onAttention = vi.fn();
  return { state: new AppState(projects, onChange, onAttention), onChange, onAttention };
}

describe('AppState', () => {
  it('adds projects once, sorted by name, and removes only projects without sessions', () => {
    const { state } = setup([]);
    expect(state.addProject('/b/zeta')).toBe(true);
    expect(state.addProject('/a/alpha')).toBe(true);
    expect(state.addProject('/b/zeta')).toBe(false);
    expect(state.projectList().map((p) => p.name)).toEqual(['alpha', 'zeta']);

    state.addSession('1', '/b/zeta', 'shell');
    expect(state.removeProject('/b/zeta')).toBe(false);
    state.removeSession('1');
    expect(state.removeProject('/b/zeta')).toBe(true);
    expect(state.removeProject('/b/zeta')).toBe(false);
  });

  it('marks a project as unavailable and back, emits only on change and still lets it be removed', () => {
    const { state, onChange } = setup();
    state.setProjectAvailable('/work/app', true);
    state.setProjectAvailable('/unknown', false);
    expect(onChange).not.toHaveBeenCalled();

    state.setProjectAvailable('/work/app', false);
    state.setProjectAvailable('/work/app', false);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(state.snapshot().projects).toEqual([{ path: '/work/app', name: 'app', unavailable: true }]);

    state.setProjectAvailable('/work/app', true);
    expect(state.snapshot().projects).toEqual([{ path: '/work/app', name: 'app' }]);

    state.setProjectAvailable('/work/app', false);
    expect(state.removeProject('/work/app')).toBe(true);
    expect(state.projectList()).toEqual([]);
  });

  it('numbers sessions of the same kind per project and activates the new one', () => {
    const { state } = setup();
    state.addSession('1', '/work/app', 'claude');
    state.addSession('2', '/work/app', 'claude');
    state.addSession('3', '/work/app', 'codex');
    const snapshot = state.snapshot();
    expect(snapshot.sessions.map((s) => s.title)).toEqual(['Claude', 'Claude 2', 'Codex']);
    expect(snapshot.activeId).toBe('3');
  });

  it('activates the last session when the active one is removed', () => {
    const { state } = setup();
    state.addSession('1', '/work/app', 'shell');
    state.addSession('2', '/work/app', 'shell');
    state.activate('1');
    state.removeSession('1');
    expect(state.active).toBe('2');
    state.removeSession('2');
    expect(state.active).toBeUndefined();
  });

  it('asks for attention only when the user is not looking at the session', () => {
    const { state, onAttention } = setup();
    state.addSession('1', '/work/app', 'claude');
    state.addSession('2', '/work/app', 'claude');

    state.setActivity('2', 'done');
    expect(onAttention).not.toHaveBeenCalled();
    expect(state.session('2')?.unseen).toBe(false);

    state.setActivity('1', 'waiting', 'Claude needs your permission');
    expect(onAttention).toHaveBeenCalledWith(expect.objectContaining({
      activity: 'waiting', message: 'Claude needs your permission', project: { path: '/work/app', name: 'app' },
    }));
    expect(state.session('1')?.unseen).toBe(true);
    expect(state.unseenCount()).toBe(1);

    state.activate('1');
    expect(state.session('1')?.unseen).toBe(false);
  });

  it('treats an unfocused window as not looking and clears the mark on focus', () => {
    const { state, onAttention } = setup();
    state.addSession('1', '/work/app', 'claude');
    state.setFocused(false);
    state.setActivity('1', 'done');
    expect(onAttention).toHaveBeenCalledTimes(1);
    state.setFocused(true);
    expect(state.session('1')?.unseen).toBe(false);
  });

  it('does not report the same activity twice or change an exited session', () => {
    const { state, onAttention } = setup();
    state.addSession('1', '/work/app', 'claude');
    state.setFocused(false);
    state.setActivity('1', 'done');
    state.setActivity('1', 'done');
    state.setExited('1', 0);
    state.setActivity('1', 'working');
    expect(onAttention).toHaveBeenCalledTimes(1);
    expect(state.session('1')).toMatchObject({ activity: 'exited', exitCode: 0 });
  });

  it('prefers the terminal title over the prompt title', () => {
    const { state } = setup();
    state.addSession('1', '/work/app', 'claude');
    state.setTitle('1', '✳ Claude Code', 'terminal');
    state.setTitle('1', '  fix   the\nlogin bug ', 'prompt');
    expect(state.session('1')?.title).toBe('fix the login bug');
    state.setTitle('1', 'Login fix', 'terminal');
    state.setTitle('1', 'another prompt', 'prompt');
    expect(state.session('1')?.title).toBe('Login fix');
    state.setTitle('1', '⠸ Login fix', 'terminal');
    state.setTitle('1', '✳ Login fix', 'terminal');
    expect(state.session('1')?.title).toBe('Login fix');
    state.setTitle('1', '   ', 'terminal');
    expect(state.session('1')?.title).toBe('Login fix');
  });

  it('stores status and limits and emits only on change', () => {
    const { state, onChange } = setup();
    state.addSession('1', '/work/app', 'claude');
    onChange.mockClear();
    state.setStatus('1', { contextPercent: 12, model: 'Opus' });
    state.setStatus('1', { contextPercent: 12 });
    expect(onChange).toHaveBeenCalledTimes(1);
    state.setLimits('claude', { fiveHour: { usedPercent: 40, resetsAt: null }, observedAt: '2026-12-04T10:00:00.000Z' });
    expect(state.snapshot().limits.claude?.fiveHour?.usedPercent).toBe(40);
    expect(state.snapshot().sessions[0]).toMatchObject({ contextPercent: 12, model: 'Opus' });
  });
});
