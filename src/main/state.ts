import { basename } from 'node:path';
import type { Activity, PlanLimits, Project, SessionInfo, SessionKind, Snapshot } from './types';

export type Attention = { session: SessionInfo; project?: Project; activity: 'waiting' | 'done'; message?: string };

/** Projects, running sessions and plan limits. The main process owns it; the renderer gets snapshots. */
export class AppState {
  private projects: Project[];
  private readonly sessions = new Map<string, SessionInfo>();
  private limits: Snapshot['limits'] = {};
  private activeId: string | undefined;
  private focused = true;
  private readonly titledByTerminal = new Set<string>();

  constructor(
    projects: Project[],
    private readonly onChange: (snapshot: Snapshot) => void,
    /** Called when a session needs the user's eye while they look elsewhere. */
    private readonly onAttention: (attention: Attention) => void,
  ) {
    this.projects = [...projects];
  }

  snapshot(): Snapshot {
    return {
      projects: [...this.projects],
      sessions: [...this.sessions.values()].map((s) => ({ ...s })),
      limits: { ...this.limits },
      ...(this.activeId ? { activeId: this.activeId } : {}),
    };
  }

  projectList(): Project[] {
    return [...this.projects];
  }

  hasProject(path: string): boolean {
    return this.projects.some((p) => p.path === path);
  }

  session(id: string): SessionInfo | undefined {
    return this.sessions.get(id);
  }

  get active(): string | undefined {
    return this.activeId;
  }

  unseenCount(): number {
    return [...this.sessions.values()].filter((s) => s.unseen).length;
  }

  addProject(path: string): boolean {
    if (this.hasProject(path)) return false;
    this.projects.push({ path, name: basename(path) || path });
    this.projects.sort((a, b) => a.name.localeCompare(b.name));
    this.emit();
    return true;
  }

  /** Marks whether a project's folder can be reached; an unavailable project stays in the list. */
  setProjectAvailable(path: string, available: boolean): void {
    const index = this.projects.findIndex((p) => p.path === path);
    if (index === -1 || !this.projects[index].unavailable === available) return;
    const { name } = this.projects[index];
    this.projects[index] = { path, name, ...(available ? {} : { unavailable: true as const }) };
    this.emit();
  }

  /** Only projects without sessions can be removed. */
  removeProject(path: string): boolean {
    if ([...this.sessions.values()].some((s) => s.projectPath === path)) return false;
    const before = this.projects.length;
    this.projects = this.projects.filter((p) => p.path !== path);
    if (this.projects.length === before) return false;
    this.emit();
    return true;
  }

  addSession(id: string, projectPath: string, kind: SessionKind): void {
    const sameKind = [...this.sessions.values()].filter((s) => s.projectPath === projectPath && s.kind === kind).length;
    const label = kind === 'claude' ? 'Claude' : kind === 'codex' ? 'Codex' : 'Shell';
    this.sessions.set(id, {
      id, projectPath, kind,
      title: sameKind ? `${label} ${sameKind + 1}` : label,
      activity: 'idle',
      unseen: false,
    });
    this.activeId = id;
    this.emit();
  }

  removeSession(id: string): void {
    if (!this.sessions.delete(id)) return;
    this.titledByTerminal.delete(id);
    if (this.activeId === id) this.activeId = [...this.sessions.keys()].at(-1);
    this.emit();
  }

  activate(id: string): void {
    const session = this.sessions.get(id);
    if (!session) return;
    this.activeId = id;
    session.unseen = false;
    this.emit();
  }

  setFocused(focused: boolean): void {
    this.focused = focused;
    const active = this.activeId ? this.sessions.get(this.activeId) : undefined;
    if (focused && active?.unseen) {
      active.unseen = false;
      this.emit();
    }
  }

  /** A title the program set in the terminal wins over one derived from the first prompt. */
  setTitle(id: string, title: string, source: 'terminal' | 'prompt'): void {
    const session = this.sessions.get(id);
    // CLIs put spinners and status symbols in front of the title; they would change it many times a second.
    const clean = title.replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!session || !clean || session.title === clean) return;
    // A bare program name says less than the first prompt.
    if (source === 'terminal' && /^(claude code|claude|codex)$/i.test(clean)) return;
    if (source === 'prompt' && this.titledByTerminal.has(id)) return;
    if (source === 'terminal') this.titledByTerminal.add(id);
    session.title = clean;
    this.emit();
  }

  setActivity(id: string, activity: Activity, message?: string): void {
    const session = this.sessions.get(id);
    if (!session || session.activity === 'exited' || session.activity === activity) return;
    session.activity = activity;
    if (activity === 'waiting' || activity === 'done') {
      const looking = this.focused && this.activeId === id;
      if (!looking) {
        session.unseen = true;
        const project = this.projects.find((p) => p.path === session.projectPath);
        this.onAttention({ session: { ...session }, ...(project ? { project } : {}), activity, ...(message ? { message } : {}) });
      }
    }
    this.emit();
  }

  setExited(id: string, exitCode: number): void {
    const session = this.sessions.get(id);
    if (!session) return;
    session.activity = 'exited';
    session.exitCode = exitCode;
    this.emit();
  }

  setStatus(id: string, status: { contextPercent?: number; contextTokens?: number; model?: string }): void {
    const session = this.sessions.get(id);
    if (!session) return;
    let changed = false;
    for (const key of ['contextPercent', 'contextTokens', 'model'] as const) {
      const value = status[key];
      if (value !== undefined && session[key] !== value) {
        (session as unknown as Record<string, unknown>)[key] = value;
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  setLimits(provider: 'claude' | 'codex', limits: PlanLimits): void {
    this.limits = { ...this.limits, [provider]: limits };
    this.emit();
  }

  private emit(): void {
    this.onChange(this.snapshot());
  }
}
