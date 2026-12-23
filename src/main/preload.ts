import { contextBridge, ipcRenderer } from 'electron';
import type { MenuCommand, SessionKind, Snapshot } from './types';

function listen<T extends unknown[]>(channel: string, callback: (...args: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, ...args: unknown[]) => callback(...(args as T));
  ipcRenderer.on(channel, listener);
  return () => { ipcRenderer.removeListener(channel, listener); };
}

contextBridge.exposeInMainWorld('terminals', {
  getState: (): Promise<Snapshot | undefined> => ipcRenderer.invoke('state:get'),
  create: (projectPath: string, kind: SessionKind, cols: number, rows: number): Promise<string | undefined> =>
    ipcRenderer.invoke('session:create', projectPath, kind, cols, rows),
  close: (id: string): Promise<void> => ipcRenderer.invoke('session:close', id),
  activate: (id: string): void => ipcRenderer.send('session:activate', id),
  setTitle: (id: string, title: string): void => ipcRenderer.send('session:title', id, title),
  addProject: (): Promise<string | undefined> => ipcRenderer.invoke('project:add'),
  checkProject: (path: string): void => ipcRenderer.send('project:check', path),
  removeProject: (path: string): void => ipcRenderer.send('project:remove', path),
  write: (id: string, data: string): void => ipcRenderer.send('pty:write', id, data),
  resize: (id: string, cols: number, rows: number): void => ipcRenderer.send('pty:resize', id, cols, rows),
  onData: (callback: (id: string, data: string) => void) => listen('pty:data', callback),
  onExit: (callback: (id: string, exitCode: number) => void) => listen('pty:exit', callback),
  onState: (callback: (snapshot: Snapshot) => void) => listen('state', callback),
  onMenu: (callback: (command: MenuCommand) => void) => listen('menu', callback),
});
