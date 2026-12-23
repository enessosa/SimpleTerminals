import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createProjectChecker, isReachable, loadProjects, saveProjects } from './projects';

const dir = () => mkdtempSync(join(tmpdir(), 'st-projects-'));

describe('projects file', () => {
  it('saves and loads project paths, sorted by name', () => {
    const file = join(dir(), 'nested', 'projects.json');
    saveProjects(file, [{ path: '/b/zeta', name: 'zeta' }, { path: '/a/alpha', name: 'alpha' }]);
    expect(loadProjects(file, () => true)).toEqual([{ path: '/a/alpha', name: 'alpha' }, { path: '/b/zeta', name: 'zeta' }]);
  });

  it('drops relative, duplicate and malformed entries', () => {
    const file = join(dir(), 'projects.json');
    writeFileSync(file, JSON.stringify({ projects: ['/ok', 'relative', '/ok', 42] }));
    expect(loadProjects(file, () => true)).toEqual([{ path: '/ok', name: 'ok' }]);
  });

  it('keeps folders that cannot be reached, also after saving, until they are back', () => {
    const file = join(dir(), 'projects.json');
    writeFileSync(file, JSON.stringify({ projects: ['/ok', '/gone'] }));
    const projects = loadProjects(file, (path) => path !== '/gone');
    expect(projects).toEqual([{ path: '/gone', name: 'gone', unavailable: true }, { path: '/ok', name: 'ok' }]);
    saveProjects(file, projects);
    expect(loadProjects(file, () => true)).toEqual([{ path: '/gone', name: 'gone' }, { path: '/ok', name: 'ok' }]);
  });

  it('starts empty without a readable file', () => {
    const root = dir();
    expect(loadProjects(join(root, 'missing.json'))).toEqual([]);
    writeFileSync(join(root, 'broken.json'), '{');
    expect(loadProjects(join(root, 'broken.json'))).toEqual([]);
    writeFileSync(join(root, 'wrong.json'), '{"projects":"x"}');
    expect(loadProjects(join(root, 'wrong.json'))).toEqual([]);
  });
});

describe('project check', () => {
  it('only counts existing folders as reachable', async () => {
    const root = dir();
    mkdirSync(join(root, 'folder'));
    writeFileSync(join(root, 'file'), '');
    expect(await isReachable(join(root, 'folder'))).toBe(true);
    expect(await isReachable(join(root, 'file'))).toBe(false);
    expect(await isReachable(join(root, 'missing'))).toBe(false);
  });

  it('reports each folder on its own and does not repeat a check that hangs', async () => {
    const onResult = vi.fn();
    let answer: (value: boolean) => void = () => undefined;
    const reachable = vi.fn((path: string) => path === '/slow' ? new Promise<boolean>((resolve) => { answer = resolve; }) : Promise.resolve(true));
    const check = createProjectChecker(onResult, reachable);
    const slow = { path: '/slow', name: 'slow' };

    const first = check([slow]);
    await check([slow, { path: '/ok', name: 'ok' }]);
    expect(onResult.mock.calls).toEqual([['/ok', true]]);
    expect(reachable.mock.calls.filter(([path]) => path === '/slow')).toHaveLength(1);

    answer(false);
    await first;
    expect(onResult).toHaveBeenLastCalledWith('/slow', false);
    const again = check([slow]);
    answer(true);
    await again;
    expect(onResult).toHaveBeenLastCalledWith('/slow', true);
  });
});
