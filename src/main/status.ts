// Passive status: read what Claude Code and Codex already report, never ask the model.
import { open, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { LimitWindow, PlanLimits } from './types';

export interface SessionStatus {
  contextPercent?: number;
  contextTokens?: number;
  model?: string;
  limits?: PlanLimits;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const finite = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Epoch seconds, epoch milliseconds or an ISO string → ISO string. */
export function toIso(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value < 1e12 ? value * 1000 : value).toISOString();
  }
  if (typeof value === 'string' && value) {
    const time = Date.parse(value);
    return Number.isNaN(time) ? null : new Date(time).toISOString();
  }
  return null;
}

function limitWindow(raw: unknown, percentKey: string): LimitWindow | undefined {
  if (!isRecord(raw)) return undefined;
  const used = finite(raw[percentKey]);
  return used === undefined ? undefined : { usedPercent: Math.max(0, Math.min(100, used)), resetsAt: toIso(raw.resets_at) };
}

function limits(fiveHour: LimitWindow | undefined, sevenDay: LimitWindow | undefined, now: Date): PlanLimits | undefined {
  if (!fiveHour && !sevenDay) return undefined;
  return { ...(fiveHour ? { fiveHour } : {}), ...(sevenDay ? { sevenDay } : {}), observedAt: now.toISOString() };
}

/** The JSON Claude Code passes to its status line command. */
export function parseClaudeStatus(input: unknown, now = new Date()): SessionStatus {
  if (!isRecord(input)) return {};
  const status: SessionStatus = {};
  const context = isRecord(input.context_window) ? input.context_window : undefined;
  const percent = finite(context?.used_percentage);
  if (percent !== undefined) status.contextPercent = Math.max(0, Math.min(100, percent));
  const tokens = finite(context?.total_input_tokens);
  if (tokens !== undefined) status.contextTokens = tokens;
  const model = isRecord(input.model) ? input.model : undefined;
  const name = model?.display_name ?? model?.id;
  if (typeof name === 'string' && name) status.model = name;
  const rate = isRecord(input.rate_limits) ? input.rate_limits : undefined;
  const plan = limits(limitWindow(rate?.five_hour, 'used_percentage'), limitWindow(rate?.seven_day, 'used_percentage'), now);
  if (plan) status.limits = plan;
  return status;
}

/** Codex keeps its files in `CODEX_HOME`, by default `~/.codex`. */
export const codexHome = (env: NodeJS.ProcessEnv, home = homedir()): string => env.CODEX_HOME || join(home, '.codex');

/**
 * The newest figures in a Codex session file: context after the last request (`token_count.info`),
 * plan limits (`rate_limits`: primary = 5 hours, secondary = 7 days) and the model (`turn_context.model`).
 */
export function parseCodexRollout(text: string, now = new Date()): SessionStatus {
  const status: SessionStatus = {};
  for (const line of text.split('\n')) {
    if (!line.includes('"token_count"') && !line.includes('"turn_context"')) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(entry) || !isRecord(entry.payload)) continue;
    const payload = entry.payload;
    if (entry.type === 'turn_context' && typeof payload.model === 'string') status.model = payload.model;
    if (entry.type !== 'event_msg' || payload.type !== 'token_count') continue;
    const info = isRecord(payload.info) ? payload.info : undefined;
    const last = isRecord(info?.last_token_usage) ? info.last_token_usage : undefined;
    const used = finite(last?.total_tokens);
    const max = finite(info?.model_context_window);
    if (used !== undefined && max !== undefined && max > 0) {
      status.contextTokens = used;
      status.contextPercent = Math.min(100, (used / max) * 100);
    }
    const rate = isRecord(payload.rate_limits) ? payload.rate_limits : undefined;
    const plan = limits(limitWindow(rate?.primary, 'used_percent'), limitWindow(rate?.secondary, 'used_percent'), now);
    if (plan) status.limits = plan;
  }
  return status;
}

async function newestFirst(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse().map((name) => join(dir, name));
  } catch {
    return [];
  }
}

/** The session file of a thread (`sessions/YYYY/MM/DD/rollout-…-<thread id>.jsonl`), newest days first. */
export async function findRollout(sessionsDir: string, threadId: string): Promise<string | undefined> {
  const suffix = `-${threadId}.jsonl`;
  for (const year of await newestFirst(sessionsDir)) {
    for (const month of await newestFirst(year)) {
      for (const day of await newestFirst(month)) {
        const hit = (await readdir(day).catch(() => [] as string[])).find((name) => name.endsWith(suffix));
        if (hit) return join(day, hit);
      }
    }
  }
  return undefined;
}

/** The end of a file; session files hold the whole conversation, the figures are at the end. */
export async function readTail(path: string, bytes = 512 * 1024): Promise<string> {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const start = Math.max(0, size - bytes);
    const buffer = Buffer.alloc(size - start);
    await file.read(buffer, 0, buffer.length, start);
    const text = buffer.toString('utf8');
    return start > 0 ? text.slice(text.indexOf('\n') + 1) : text;
  } finally {
    await file.close();
  }
}

/** Figures of a Codex thread; empty when its session file cannot be found or read. */
export async function codexThreadStatus(env: NodeJS.ProcessEnv, threadId: string): Promise<SessionStatus> {
  if (!/^[\w-]{1,100}$/.test(threadId)) return {};
  try {
    const path = await findRollout(join(codexHome(env), 'sessions'), threadId);
    return path ? parseCodexRollout(await readTail(path)) : {};
  } catch {
    return {};
  }
}
