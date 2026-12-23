// Shared between the main process and the renderer (type-only on the renderer side).

export type SessionKind = 'claude' | 'codex' | 'shell';

/** working: the agent is busy; waiting: it needs the user; done: its turn ended; exited: the process is gone. */
export type Activity = 'idle' | 'working' | 'waiting' | 'done' | 'exited';

export interface LimitWindow {
  usedPercent: number;
  resetsAt: string | null;
}

export interface PlanLimits {
  fiveHour?: LimitWindow;
  sevenDay?: LimitWindow;
  observedAt: string;
}

export interface Project {
  path: string;
  name: string;
  /** The folder cannot be reached right now, e.g. its drive is not mounted. */
  unavailable?: true;
}

export interface SessionInfo {
  id: string;
  projectPath: string;
  kind: SessionKind;
  title: string;
  activity: Activity;
  /** Finished or waiting while the user was looking elsewhere. */
  unseen: boolean;
  contextPercent?: number;
  contextTokens?: number;
  model?: string;
  exitCode?: number;
}

export interface Snapshot {
  projects: Project[];
  sessions: SessionInfo[];
  limits: { claude?: PlanLimits; codex?: PlanLimits };
  activeId?: string;
}

export type MenuCommand =
  | { type: 'new-session'; kind: SessionKind }
  | { type: 'toggle-panel' }
  | { type: 'next-session'; step: 1 | -1 }
  | { type: 'select-index'; index: number };
