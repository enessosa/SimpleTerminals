import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, shell, type MenuItemConstructorOptions } from 'electron';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node-pty';
import { startHookServer, type HookEvent } from './hookServer';
import { claudeSettings, codexArgs, ENV, statusLineScript, userStatusLine } from './integration';
import { createProjectChecker, isDirectory, loadProjects, saveProjects } from './projects';
import { SessionManager } from './sessions';
import { runSingleInstance } from './singleInstance';
import { AppState, type Attention } from './state';
import { codexThreadStatus, parseClaudeStatus } from './status';
import type { MenuCommand, SessionKind, Snapshot } from './types';

const isMac = process.platform === 'darwin';
const userData = app.getPath('userData');
const projectsFile = join(userData, 'projects.json');
const runDir = join(userData, 'run');
const statusLinePath = join(runDir, 'statusline.sh');
const token = randomBytes(24).toString('hex');
let hookPort = 0;
let closeHookServer: (() => Promise<void>) | undefined;
let mainWindow: BrowserWindow | null = null;
let quitting = false;

function send(channel: string, ...args: unknown[]): void {
  if (mainWindow && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send(channel, ...args);
}

const state = new AppState(
  loadProjects(projectsFile),
  (snapshot: Snapshot) => {
    send('state', snapshot);
    app.setBadgeCount(snapshot.sessions.filter((s) => s.unseen).length);
  },
  notifyAttention,
);

const checkProjects = createProjectChecker((path, available) => state.setProjectAvailable(path, available));

const sessions = new SessionManager(spawn, {
  onData: (id, data) => send('pty:data', id, data),
  onExit: (id, exitCode) => {
    send('pty:exit', id, exitCode);
    state.setExited(id, exitCode);
    rmSync(join(runDir, `claude-${id}.json`), { force: true });
  },
});

function showWindow(): void {
  if (!mainWindow) createWindow();
  else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

function notifyAttention({ session, project, activity, message }: Attention): void {
  if (!Notification.isSupported()) return;
  const notification = new Notification({
    title: activity === 'waiting' ? `${session.title} needs you` : `${session.title} is done`,
    body: [project?.name, message].filter(Boolean).join(' · '),
  });
  notification.on('click', () => {
    showWindow();
    state.activate(session.id);
  });
  notification.show();
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

async function onHook(event: HookEvent): Promise<void> {
  const session = state.session(event.sessionId);
  if (!session || session.kind !== event.source) return;
  const id = session.id;
  const payload = isRecord(event.payload) ? event.payload : {};

  if (event.source === 'claude') {
    switch (event.event) {
      case 'status': {
        const status = parseClaudeStatus(payload);
        state.setStatus(id, status);
        if (status.limits) state.setLimits('claude', status.limits);
        return;
      }
      case 'prompt':
        state.setActivity(id, 'working');
        if (typeof payload.prompt === 'string' && !payload.prompt.startsWith('/')) state.setTitle(id, payload.prompt, 'prompt');
        return;
      case 'tool':
        if (session.activity === 'waiting') state.setActivity(id, 'working');
        return;
      case 'stop':
        state.setActivity(id, 'done');
        return;
      case 'notification':
        // The idle reminder comes after Stop and adds nothing.
        if (payload.notification_type === 'idle_prompt') return;
        state.setActivity(id, 'waiting', typeof payload.message === 'string' ? payload.message : undefined);
        return;
    }
  }

  if (payload.type === 'approval-requested') {
    state.setActivity(id, 'waiting');
    return;
  }
  if (payload.type !== 'agent-turn-complete') return;
  const inputs = payload['input-messages'];
  if (Array.isArray(inputs) && typeof inputs[0] === 'string') state.setTitle(id, inputs[0], 'prompt');
  state.setActivity(id, 'done');
  const threadId = payload['thread-id'];
  if (typeof threadId !== 'string') return;
  const status = await codexThreadStatus(process.env, threadId);
  state.setStatus(id, status);
  if (status.limits) state.setLimits('codex', status.limits);
}

/** Arguments and environment that let the app follow a claude/codex session; empty when the hook server is down. */
function integrationFor(id: string, kind: SessionKind, cwd: string): { args: string[]; env: Record<string, string> } {
  if (kind === 'shell' || !hookPort) return { args: [], env: {} };
  const env: Record<string, string> = { [ENV.port]: String(hookPort), [ENV.token]: token, [ENV.session]: id };
  if (kind === 'codex') return { args: codexArgs(hookPort, token, id), env };
  try {
    const own = userStatusLine(join(homedir(), '.claude'), cwd);
    env[ENV.statusLine] = own?.command ?? '';
    const settingsPath = join(runDir, `claude-${id}.json`);
    writeFileSync(settingsPath, JSON.stringify(claudeSettings(statusLinePath, own?.padding)));
    return { args: ['--settings', settingsPath], env };
  } catch (error) {
    console.error('claude integration unavailable', error);
    return { args: [], env: {} };
  }
}

const isKind = (value: unknown): value is SessionKind => value === 'claude' || value === 'codex' || value === 'shell';
const isDimension = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 4096;
const isSessionId = (value: unknown): value is string => typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value);
const fromWindow = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean =>
  event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame;

function createSession(projectPath: string, kind: SessionKind, cols: number, rows: number): string | undefined {
  if (!state.hasProject(projectPath)) return undefined;
  const available = isDirectory(projectPath);
  state.setProjectAvailable(projectPath, available);
  if (!available) return undefined;
  const id = sessions.peekId();
  const { args, env } = integrationFor(id, kind, projectPath);
  try {
    sessions.create({ kind, cwd: projectPath, cols, rows, args, env });
  } catch (error) {
    console.error('could not start session', error);
    return undefined;
  }
  state.addSession(id, projectPath, kind);
  return id;
}

async function closeSession(id: string): Promise<void> {
  const session = state.session(id);
  if (!session) return;
  if (session.activity === 'working' && mainWindow) {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      buttons: ['Close', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: `${session.title} is still working. Close it?`,
    });
    if (response !== 0) return;
  }
  sessions.kill(id);
  rmSync(join(runDir, `claude-${id}.json`), { force: true });
  state.removeSession(id);
}

async function addProject(): Promise<string | undefined> {
  const options: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Add project' };
  const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
  const path = result.canceled ? undefined : result.filePaths[0];
  if (!path || !isDirectory(path)) return undefined;
  if (state.addProject(path)) saveProjects(projectsFile, state.projectList());
  else state.setProjectAvailable(path, true);
  return path;
}

ipcMain.handle('state:get', (event) => (fromWindow(event) ? state.snapshot() : undefined));

ipcMain.handle('session:create', (event, projectPath: unknown, kind: unknown, cols: unknown, rows: unknown) => {
  if (!fromWindow(event) || typeof projectPath !== 'string' || !isKind(kind) || !isDimension(cols) || !isDimension(rows)) return undefined;
  return createSession(projectPath, kind, cols, rows);
});

ipcMain.handle('session:close', async (event, id: unknown) => {
  if (fromWindow(event) && isSessionId(id)) await closeSession(id);
});

ipcMain.on('session:activate', (event, id: unknown) => {
  if (fromWindow(event) && isSessionId(id)) state.activate(id);
});

ipcMain.on('session:title', (event, id: unknown, title: unknown) => {
  if (fromWindow(event) && isSessionId(id) && typeof title === 'string' && title.length <= 1000) state.setTitle(id, title, 'terminal');
});

ipcMain.handle('project:add', async (event) => (fromWindow(event) ? addProject() : undefined));

ipcMain.on('project:check', (event, path: unknown) => {
  if (fromWindow(event)) void checkProjects(state.projectList().filter((p) => p.path === path));
});

ipcMain.on('project:remove', (event, path: unknown) => {
  if (fromWindow(event) && typeof path === 'string' && state.removeProject(path)) saveProjects(projectsFile, state.projectList());
});

ipcMain.on('pty:write', (event, id: unknown, data: unknown) => {
  if (!fromWindow(event) || !isSessionId(id) || typeof data !== 'string' || data.length > 1_048_576) return;
  sessions.write(id, data);
  const session = state.session(id);
  if (!session || session.kind === 'shell') return;
  // Esc interrupts a turn without a Stop hook; Enter in Codex starts one (Codex has no prompt hook).
  if (data === '\x1b' && session.activity === 'working') state.setActivity(id, 'idle');
  else if (session.kind === 'codex' && data.includes('\r')) state.setActivity(id, 'working');
});

ipcMain.on('pty:resize', (event, id: unknown, cols: unknown, rows: unknown) => {
  if (fromWindow(event) && isSessionId(id) && isDimension(cols) && isDimension(rows)) sessions.resize(id, cols, rows);
});

function command(cmd: MenuCommand): void {
  showWindow();
  send('menu', cmd);
}

function buildMenu(): Menu {
  // Cmd shortcuts on macOS; elsewhere Ctrl+Shift, because plain Ctrl combinations belong to the terminal.
  const key = (mac: string, other: string) => (isMac ? mac : other);
  const sessionsMenu: MenuItemConstructorOptions[] = [
    { label: 'New Claude Session', accelerator: key('Cmd+T', 'Ctrl+Shift+T'), click: () => command({ type: 'new-session', kind: 'claude' }) },
    { label: 'New Codex Session', accelerator: key('Cmd+Shift+T', 'Ctrl+Shift+X'), click: () => command({ type: 'new-session', kind: 'codex' }) },
    { label: 'New Shell', accelerator: key('Cmd+Alt+T', 'Ctrl+Shift+S'), click: () => command({ type: 'new-session', kind: 'shell' }) },
    { type: 'separator' },
    { label: 'Add Project…', accelerator: key('Cmd+O', 'Ctrl+Shift+O'), click: () => void addProject() },
    { label: 'Close Session', accelerator: key('Cmd+W', 'Ctrl+Shift+W'), click: () => { if (state.active) void closeSession(state.active); } },
    { type: 'separator' },
    { label: 'Next Session', accelerator: key('Cmd+Shift+]', 'Ctrl+PageDown'), click: () => command({ type: 'next-session', step: 1 }) },
    { label: 'Previous Session', accelerator: key('Cmd+Shift+[', 'Ctrl+PageUp'), click: () => command({ type: 'next-session', step: -1 }) },
    {
      label: 'Go to Session',
      submenu: Array.from({ length: 9 }, (_, i): MenuItemConstructorOptions => ({
        label: `Session ${i + 1}`, accelerator: key(`Cmd+${i + 1}`, `Alt+${i + 1}`),
        click: () => command({ type: 'select-index', index: i }),
      })),
    },
  ];
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { label: `Quit ${app.name}`, accelerator: 'Cmd+Q', click: () => void requestQuit() },
      ],
    } as MenuItemConstructorOptions] : []),
    { label: 'Sessions', submenu: sessionsMenu },
    {
      label: 'Edit',
      submenu: [
        { role: 'copy', accelerator: key('Cmd+C', 'Ctrl+Shift+C') },
        { role: 'paste', accelerator: key('Cmd+V', 'Ctrl+Shift+V') },
        { role: 'selectAll', accelerator: key('Cmd+A', 'Ctrl+Shift+A') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Panel', accelerator: key('Cmd+B', 'Ctrl+Shift+B'), click: () => command({ type: 'toggle-panel' }) },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' } as MenuItemConstructorOptions]),
      ],
    },
    { role: 'windowMenu' },
  ];
  return Menu.buildFromTemplate(template);
}

/** Quits, after asking when an agent is still working or waiting for the user. */
async function requestQuit(): Promise<void> {
  const busy = state.snapshot().sessions.filter((s) => s.activity === 'working' || s.activity === 'waiting').length;
  if (busy > 0 && mainWindow) {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      buttons: ['Quit', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: `${busy} agent session${busy === 1 ? ' is' : 's are'} still busy. Quit anyway?`,
    });
    if (response !== 0) return;
  }
  app.quit();
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 480,
    minHeight: 300,
    backgroundColor: '#1e1e1e',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    autoHideMenuBar: !isMac,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: join(__dirname, 'preload.js'),
    },
  });
  mainWindow = window;

  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(({ url }) => {
    const target = URL.parse(url);
    if (target?.protocol === 'http:' || target?.protocol === 'https:') {
      void shell.openExternal(target.href).catch(console.error);
    }
    return { action: 'deny' };
  });

  window.on('focus', () => {
    state.setFocused(true);
    void checkProjects(state.projectList());
  });
  window.on('blur', () => state.setFocused(false));
  window.on('close', (event) => {
    if (quitting) return;
    // The window is the app: closing it quits, after asking if an agent is busy.
    event.preventDefault();
    void requestQuit();
  });
  window.on('closed', () => {
    mainWindow = null;
    sessions.killAll();
    app.quit();
  });

  void window.loadFile(join(__dirname, '../renderer/index.html')).catch(console.error);
}

function prepareRunDir(): void {
  rmSync(runDir, { recursive: true, force: true });
  mkdirSync(runDir, { recursive: true });
  writeFileSync(statusLinePath, statusLineScript(), { mode: 0o755 });
}

async function start(): Promise<void> {
  try {
    prepareRunDir();
    const server = await startHookServer(token, (event) => void onHook(event).catch(console.error));
    hookPort = server.port;
    closeHookServer = server.close;
  } catch (error) {
    console.error('status and notifications unavailable', error);
  }
  // Packaged apps take the icon from the bundle; in development the dock would show Electron's.
  if (isMac && !app.isPackaged) app.dock?.setIcon(join(__dirname, '../../build/icon.png'));
  Menu.setApplicationMenu(buildMenu());
  createWindow();
  app.on('activate', () => {
    if (!mainWindow) createWindow();
  });
}

runSingleInstance(app, () => void app.whenReady().then(start), () => {
  // Without a window the first instance is still starting (its window comes up anyway) or already quitting.
  if (mainWindow) showWindow();
});

// Also runs when the system or a signal ends the app (Electron turns SIGTERM into a quit), so it must never ask.
app.on('before-quit', () => {
  quitting = true;
  sessions.killAll();
  void closeHookServer?.();
});
app.on('window-all-closed', () => app.quit());
