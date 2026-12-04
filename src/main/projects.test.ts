import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadProjects, saveProjects } from './projects';

const dir = () => mkdtempSync(join(tmpdir(), 'st-projects-'));

describe('projects file', () => {
  it('saves and loads project paths, sorted by name', () => {
    const file = join(dir(), 'nested', 'projects.json');
    saveProjects(file, [{ path: '/b/zeta', name: 'zeta' }, { path: '/a/alpha', name: 'alpha' }]);
    expect(loadProjects(file, () => true)).toEqual([{ path: '/a/alpha', name: 'alpha' }, { path: '/b/zeta', name: 'zeta' }]);
  });

  it('drops relative, duplicate, missing and malformed entries', () => {
    const file = join(dir(), 'projects.json');
    writeFileSync(file, JSON.stringify({ projects: ['/ok', 'relative', '/ok', 42, '/gone'] }));
    expect(loadProjects(file, (path) => path !== '/gone')).toEqual([{ path: '/ok', name: 'ok' }]);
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
