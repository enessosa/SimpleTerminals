import { describe, expect, it, vi } from 'vitest';
import { runSingleInstance } from './singleInstance';

function fakeApp(gotLock: boolean) {
  let listener: (() => void) | undefined;
  return {
    requestSingleInstanceLock: vi.fn(() => gotLock),
    quit: vi.fn(),
    on: vi.fn((_event: 'second-instance', callback: () => void) => { listener = callback; }),
    secondStart: () => listener?.(),
  };
}

describe('runSingleInstance', () => {
  it('starts the first instance and tells it about later starts', () => {
    const app = fakeApp(true);
    const start = vi.fn();
    const onSecondInstance = vi.fn();
    runSingleInstance(app, start, onSecondInstance);
    expect(start).toHaveBeenCalledTimes(1);
    expect(app.quit).not.toHaveBeenCalled();
    expect(onSecondInstance).not.toHaveBeenCalled();
    app.secondStart();
    expect(onSecondInstance).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('quits a second instance without starting it', () => {
    const app = fakeApp(false);
    const start = vi.fn();
    runSingleInstance(app, start, vi.fn());
    expect(app.quit).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });
});
