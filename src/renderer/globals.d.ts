import type { MenuCommand, SessionKind, Snapshot } from '../main/types';

declare global {
  interface Window {
    terminals: {
      getState(): Promise<Snapshot | undefined>;
      create(projectPath: string, kind: SessionKind, cols: number, rows: number): Promise<string | undefined>;
      close(id: string): Promise<void>;
      activate(id: string): void;
      setTitle(id: string, title: string): void;
      addProject(): Promise<string | undefined>;
      checkProject(path: string): void;
      removeProject(path: string): void;
      write(id: string, data: string): void;
      resize(id: string, cols: number, rows: number): void;
      onData(callback: (id: string, data: string) => void): () => void;
      onExit(callback: (id: string, exitCode: number) => void): () => void;
      onState(callback: (snapshot: Snapshot) => void): () => void;
      onMenu(callback: (command: MenuCommand) => void): () => void;
    };
  }
}
