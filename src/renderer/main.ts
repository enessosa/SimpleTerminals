import '@xterm/xterm/css/xterm.css';
import './style.css';
import type { MenuCommand, SessionKind, Snapshot } from '../main/types';
import { KIND_LABEL, orderedSessions, stepSession } from './format';
import { renderPanel, renderWelcome, type PanelActions } from './panel';
import { TerminalView } from './terminalView';

const api = window.terminals;
const isMac = navigator.userAgent.includes('Macintosh');
const shortcut = (mac: string, other: string) => (isMac ? mac : other);

const stage = document.getElementById('stage') as HTMLElement;
const panel = document.getElementById('panel') as HTMLElement;
const edge = document.getElementById('edge') as HTMLElement;
const welcome = document.getElementById('welcome') as HTMLElement;
const toast = document.getElementById('toast') as HTMLElement;
document.body.classList.toggle('mac', isMac);

const views = new Map<string, TerminalView>();
/** Output or exits that arrive before a view knows its id. */
const early = new Map<string, (string | number)[]>();
let snapshot: Snapshot = { projects: [], sessions: [], limits: {} };
let shownId: string | undefined;

// --- Overlay panel: shown on hover at the left edge, never changes the terminal's size. ---
let pinned = false;
let hideTimer: number | undefined;

function setPanel(open: boolean): void {
  window.clearTimeout(hideTimer);
  document.body.classList.toggle('panel-open', open);
  if (!open) views.get(shownId ?? '')?.terminal.focus();
}

edge.addEventListener('mouseenter', () => setPanel(true));
panel.addEventListener('mouseenter', () => window.clearTimeout(hideTimer));
panel.addEventListener('mouseleave', () => {
  if (pinned) return;
  hideTimer = window.setTimeout(() => setPanel(false), 250);
});

function togglePin(): void {
  pinned = !pinned;
  document.body.classList.toggle('panel-pinned', pinned);
  setPanel(pinned);
}

let toastTimer: number | undefined;
function showToast(text: string): void {
  toast.textContent = text;
  toast.classList.add('visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 4000);
}

// --- Sessions ---
async function newSession(kind: SessionKind, projectPath?: string): Promise<void> {
  let path: string | undefined = projectPath
    ?? snapshot.sessions.find((s) => s.id === snapshot.activeId)?.projectPath
    ?? (snapshot.projects.find((p) => !p.unavailable) ?? snapshot.projects[0])?.path;
  if (!path) path = await api.addProject();
  if (!path) return;

  // The view measures the size before the process starts, so the CLI draws its first screen at the right width.
  const view = new TerminalView(stage, kind);
  view.setVisible(true);
  const { cols, rows } = view.terminal;
  const id = await api.create(path, kind, cols, rows);
  if (!id) {
    view.dispose();
    showToast(`Could not start ${KIND_LABEL[kind]} in ${path}.`);
    return;
  }
  view.id = id;
  views.set(id, view);
  for (const item of early.get(id) ?? []) {
    if (typeof item === 'string') view.terminal.write(item);
    else view.markExited(item);
  }
  early.delete(id);
  if (view.terminal.cols !== cols || view.terminal.rows !== rows) api.resize(id, view.terminal.cols, view.terminal.rows);
  setPanel(pinned);
  show(snapshot.activeId);
}

function show(id: string | undefined): void {
  shownId = id && views.has(id) ? id : undefined;
  for (const [viewId, view] of views) view.setVisible(viewId === shownId);
  // A view that is still starting has no id yet; hide it once another one is shown.
  for (const child of stage.querySelectorAll<HTMLElement>('.term-view.visible')) {
    if (![...views.values()].some((v) => v.element === child && v.id === shownId)) child.classList.remove('visible');
  }
  welcome.classList.toggle('visible', snapshot.sessions.length === 0);
}

const actions: PanelActions = {
  newSession: (projectPath, kind) => void newSession(kind, projectPath),
  activate: (id) => api.activate(id),
  close: (id) => void api.close(id),
  addProject: () => void api.addProject(),
  checkProject: (path) => api.checkProject(path),
  removeProject: (path) => api.removeProject(path),
};

function applySnapshot(next: Snapshot): void {
  snapshot = next;
  const alive = new Set(next.sessions.map((s) => s.id));
  for (const [id, view] of views) {
    if (!alive.has(id)) {
      view.dispose();
      views.delete(id);
    }
  }
  renderPanel(panel, next, actions);
  renderWelcome(welcome, next, actions, shortcut);
  if (next.activeId !== shownId || next.sessions.length === 0) show(next.activeId);
  const active = next.sessions.find((s) => s.id === next.activeId);
  document.title = active ? `${active.title} — SimpleTerminals` : 'SimpleTerminals';
}

function onMenu(command: MenuCommand): void {
  switch (command.type) {
    case 'new-session':
      void newSession(command.kind);
      return;
    case 'toggle-panel':
      togglePin();
      return;
    case 'next-session': {
      const id = stepSession(orderedSessions(snapshot), snapshot.activeId, command.step);
      if (id) api.activate(id);
      return;
    }
    case 'select-index': {
      const id = orderedSessions(snapshot)[command.index]?.id;
      if (id) api.activate(id);
    }
  }
}

api.onData((id, data) => {
  const view = views.get(id);
  if (view) view.terminal.write(data);
  else early.set(id, [...(early.get(id) ?? []), data]);
});
api.onExit((id, exitCode) => {
  const view = views.get(id);
  if (view) view.markExited(exitCode);
  else early.set(id, [...(early.get(id) ?? []), exitCode]);
});
api.onState(applySnapshot);
api.onMenu(onMenu);

new ResizeObserver(() => {
  for (const view of views.values()) view.fit();
}).observe(stage);

void api.getState().then((initial) => {
  if (initial) applySnapshot(initial);
});
