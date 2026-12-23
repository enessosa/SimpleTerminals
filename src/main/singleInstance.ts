/** The part of Electron's `app` this needs; tests pass a fake. */
export interface InstanceApp {
  requestSingleInstanceLock(): boolean;
  quit(): void;
  on(event: 'second-instance', listener: () => void): unknown;
}

/**
 * Runs `start` only in the first instance. Two instances would share (and delete) each other's run directory and
 * overwrite each other's project list, so a second one quits at once and the first is told to show itself.
 */
export function runSingleInstance(app: InstanceApp, start: () => void, onSecondInstance: () => void): void {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  app.on('second-instance', () => onSecondInstance());
  start();
}
