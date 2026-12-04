import type { SessionInfo, SessionKind, Snapshot } from '../main/types';

export const KIND_LABEL: Record<SessionKind, string> = { claude: 'Claude', codex: 'Codex', shell: 'Shell' };

/** Sessions in the order the panel shows them: by project, then by start. */
export function orderedSessions(snapshot: Snapshot): SessionInfo[] {
  const order = new Map(snapshot.projects.map((p, i) => [p.path, i]));
  return snapshot.sessions
    .map((session, index) => ({ session, index }))
    .sort((a, b) => (order.get(a.session.projectPath) ?? 1e9) - (order.get(b.session.projectPath) ?? 1e9) || a.index - b.index)
    .map(({ session }) => session);
}

/** Time until a reset, e.g. "2h 10m", "3d 4h", "12m"; "" when unknown or past. */
export function formatUntil(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const minutes = Math.round((Date.parse(iso) - now) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0) return '';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return hours ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return rest ? `${hours}h ${rest}m` : `${hours}h`;
  return `${rest}m`;
}

export function formatTokens(tokens: number | undefined): string {
  if (tokens === undefined) return '';
  return tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens);
}

/** The session the step lands on, wrapping around; undefined when there are none. */
export function stepSession(ordered: SessionInfo[], activeId: string | undefined, step: 1 | -1): string | undefined {
  if (ordered.length === 0) return undefined;
  const index = ordered.findIndex((s) => s.id === activeId);
  if (index === -1) return ordered[0].id;
  return ordered[(index + step + ordered.length) % ordered.length].id;
}
