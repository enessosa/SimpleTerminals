import { afterEach, describe, expect, it, vi } from 'vitest';
import { startHookServer, type HookEvent } from './hookServer';

const servers: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function setup() {
  const onEvent = vi.fn<(event: HookEvent) => void>();
  const server = await startHookServer('token', onEvent);
  servers.push(server);
  const post = (path: string, body: string, auth = 'Bearer token', method = 'POST') =>
    fetch(`http://127.0.0.1:${server.port}${path}`, { method, headers: { authorization: auth }, ...(method === 'POST' ? { body } : {}) });
  return { onEvent, post };
}

describe('startHookServer', () => {
  it('passes Claude hook events and Codex notifications on', async () => {
    const { onEvent, post } = await setup();
    expect((await post('/claude/stop?session=3', '{"session_id":"abc"}')).status).toBe(204);
    expect((await post('/codex/notify?session=4', '{"type":"agent-turn-complete"}')).status).toBe(204);
    expect(onEvent.mock.calls).toEqual([
      [{ source: 'claude', event: 'stop', sessionId: '3', payload: { session_id: 'abc' } }],
      [{ source: 'codex', event: 'notify', sessionId: '4', payload: { type: 'agent-turn-complete' } }],
    ]);
  });

  it('accepts an empty body', async () => {
    const { onEvent, post } = await setup();
    expect((await post('/claude/prompt?session=1', '')).status).toBe(204);
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ payload: null }));
  });

  it('rejects wrong tokens, routes, methods, session ids and bodies', async () => {
    const { onEvent, post } = await setup();
    expect((await post('/claude/stop?session=1', '{}', 'Bearer wrong')).status).toBe(401);
    expect((await post('/claude/stop?session=1', '{}', '')).status).toBe(401);
    expect((await post('/claude/other?session=1', '{}')).status).toBe(404);
    expect((await post('/claude/stop?session=1', '', 'Bearer token', 'GET')).status).toBe(404);
    expect((await post('/claude/stop?session=0', '{}')).status).toBe(400);
    expect((await post('/claude/stop', '{}')).status).toBe(400);
    expect((await post('/claude/stop?session=1', '{not json')).status).toBe(400);
    expect(onEvent).not.toHaveBeenCalled();
  });
});
