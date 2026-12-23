import type { LimitWindow, PlanLimits, Project, SessionInfo, SessionKind, Snapshot } from '../main/types';
import { formatTokens, formatUntil, KIND_LABEL, orderedSessions } from './format';

export interface PanelActions {
  newSession(projectPath: string, kind: SessionKind): void;
  activate(id: string): void;
  close(id: string): void;
  addProject(): void;
  checkProject(path: string): void;
  removeProject(path: string): void;
}

type Child = Node | string | false | undefined;

function h(tag: string, props: Record<string, string> = {}, ...children: Child[]): HTMLElement {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') element.className = value;
    else element.setAttribute(key, value);
  }
  for (const child of children) if (child !== false && child !== undefined) element.append(child);
  return element;
}

function button(label: string, title: string, onClick: () => void, className = ''): HTMLElement {
  const element = h('button', { type: 'button', title, class: className }, label);
  element.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return element;
}

const ACTIVITY_TITLE: Record<SessionInfo['activity'], string> = {
  idle: 'Idle',
  working: 'Working',
  waiting: 'Needs you',
  done: 'Done',
  exited: 'Exited',
};

function sessionRow(session: SessionInfo, active: boolean, index: number, actions: PanelActions): HTMLElement {
  const context = session.contextPercent !== undefined
    ? h('span', { class: 'context', title: `Context ${session.contextPercent.toFixed(1)} %${session.contextTokens !== undefined ? ` · ${formatTokens(session.contextTokens)} tokens` : ''}` },
      `${Math.round(session.contextPercent)}%`)
    : undefined;
  const row = h('li', { class: `session${active ? ' active' : ''}${session.unseen ? ' unseen' : ''}`, title: session.model ? `${session.title} · ${session.model}` : session.title },
    h('span', { class: `dot ${session.activity}`, title: ACTIVITY_TITLE[session.activity] }),
    h('span', { class: `kind ${session.kind}` }, KIND_LABEL[session.kind].slice(0, 2)),
    h('span', { class: 'title' }, session.title),
    context,
    index < 9 ? h('span', { class: 'shortcut' }, `${index + 1}`) : undefined,
    button('×', 'Close session', () => actions.close(session.id), 'close'),
  );
  row.addEventListener('click', () => actions.activate(session.id));
  return row;
}

/** The start buttons of a project; while its folder cannot be reached, a note and a button to look again. */
function newButtons(project: Project, actions: PanelActions): HTMLElement {
  if (project.unavailable) {
    return h('span', { class: 'new' },
      h('span', { class: 'unavailable', title: `${project.path} cannot be reached` }, 'Folder not available'),
      button('Check again', `Check whether ${project.path} is back`, () => actions.checkProject(project.path)));
  }
  return h('span', { class: 'new' },
    ...(['claude', 'codex', 'shell'] as const).map((kind) =>
      button(`+ ${KIND_LABEL[kind]}`, `New ${KIND_LABEL[kind]} session in ${project.name}`, () => actions.newSession(project.path, kind), `new-${kind}`)),
  );
}

function limitLine(label: string, window: LimitWindow | undefined): HTMLElement | undefined {
  if (!window) return undefined;
  const level = window.usedPercent >= 90 ? 'high' : window.usedPercent >= 70 ? 'mid' : 'low';
  const until = formatUntil(window.resetsAt);
  const bar = h('span', { class: 'bar' }, h('span', { class: `fill ${level}`, style: `width: ${window.usedPercent}%` }));
  return h('div', { class: 'limit', title: until ? `Resets in ${until}` : '' },
    h('span', { class: 'window' }, label), bar,
    h('span', { class: 'percent' }, `${Math.round(window.usedPercent)}%`),
    h('span', { class: 'reset' }, until));
}

function limitsBlock(name: string, limits: PlanLimits | undefined): HTMLElement | undefined {
  if (!limits || (!limits.fiveHour && !limits.sevenDay)) return undefined;
  return h('div', { class: 'limits-block' },
    h('div', { class: 'limits-title' }, name),
    limitLine('5h', limits.fiveHour),
    limitLine('7d', limits.sevenDay));
}

export function renderPanel(root: HTMLElement, snapshot: Snapshot, actions: PanelActions): void {
  const ordered = orderedSessions(snapshot);
  const indexOf = new Map(ordered.map((s, i) => [s.id, i]));
  const projects = snapshot.projects.map((project) => {
    const sessions = ordered.filter((s) => s.projectPath === project.path);
    return h('section', { class: `project${project.unavailable ? ' missing' : ''}` },
      h('div', { class: 'project-head', title: project.path },
        h('span', { class: 'name' }, project.name),
        sessions.length === 0 && button('×', `Remove ${project.name} from the list`, () => actions.removeProject(project.path), 'remove')),
      newButtons(project, actions),
      sessions.length > 0 && h('ul', {}, ...sessions.map((s) => sessionRow(s, s.id === snapshot.activeId, indexOf.get(s.id) ?? 99, actions))));
  });
  const limits = [limitsBlock('Claude', snapshot.limits.claude), limitsBlock('Codex', snapshot.limits.codex)].filter(Boolean) as HTMLElement[];

  root.replaceChildren(
    h('div', { class: 'projects' },
      ...projects,
      button('+ Add project…', 'Add a project folder', actions.addProject, 'add-project')),
    ...(limits.length > 0 ? [h('footer', { class: 'limits' }, ...limits)] : []),
  );
}

export function renderWelcome(root: HTMLElement, snapshot: Snapshot, actions: PanelActions, shortcut: (mac: string, other: string) => string): void {
  root.replaceChildren(
    h('div', { class: 'welcome-inner' },
      h('h1', {}, 'SimpleTerminals'),
      snapshot.projects.length > 0
        ? h('ul', { class: 'welcome-projects' }, ...snapshot.projects.map((p) => h('li', { title: p.path }, h('span', { class: 'name' }, p.name), newButtons(p, actions))))
        : h('p', {}, 'Add a project folder to start Claude Code, Codex or a shell in it.'),
      button('+ Add project…', 'Add a project folder', actions.addProject, 'add-project'),
      h('p', { class: 'hint' },
        `Move the mouse to the left edge or press ${shortcut('⌘B', 'Ctrl+Shift+B')} for the panel · `
        + `${shortcut('⌘T', 'Ctrl+Shift+T')} new Claude session`)),
  );
}
