import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute } from 'node:path';
import type { Project } from './types';

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Like `isDirectory`, without blocking the app while a network drive does not answer. */
export async function isReachable(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** Checks project folders; a path whose last check still hangs is not checked a second time. */
export function createProjectChecker(
  onResult: (path: string, available: boolean) => void,
  reachable: (path: string) => Promise<boolean> = isReachable,
): (projects: Project[]) => Promise<void> {
  const running = new Set<string>();
  return async (projects) => {
    await Promise.all(projects.map(async ({ path }) => {
      if (running.has(path)) return;
      running.add(path);
      try {
        onResult(path, await reachable(path));
      } finally {
        running.delete(path);
      }
    }));
  };
}

/** Saved projects; folders that cannot be reached stay in the list, marked as unavailable. */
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
    if (typeof path !== 'string' || !isAbsolute(path) || seen.has(path)) continue;
    seen.add(path);
    projects.push({ path, name: basename(path) || path, ...(exists(path) ? {} : { unavailable: true as const }) });
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

export function saveProjects(file: string, projects: Project[]): void {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  writeFileSync(temp, `${JSON.stringify({ projects: projects.map((p) => p.path) }, null, 2)}\n`);
  renameSync(temp, file);
}
