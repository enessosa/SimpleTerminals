import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute } from 'node:path';
import type { Project } from './types';

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Saved projects; entries that are no longer folders are dropped. */
export function loadProjects(file: string, exists: (path: string) => boolean = isDirectory): Project[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
  const paths = typeof parsed === 'object' && parsed !== null ? (parsed as { projects?: unknown }).projects : undefined;
  if (!Array.isArray(paths)) return [];
  const seen = new Set<string>();
  const projects: Project[] = [];
  for (const path of paths) {
    if (typeof path !== 'string' || !isAbsolute(path) || seen.has(path) || !exists(path)) continue;
    seen.add(path);
    projects.push({ path, name: basename(path) || path });
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

export function saveProjects(file: string, projects: Project[]): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ projects: projects.map((p) => p.path) }, null, 2)}\n`);
  renameSync(temp, file);
}
