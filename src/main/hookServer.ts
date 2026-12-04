import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ClaudeEvent } from './integration';

export type HookEvent =
  | { source: 'claude'; event: ClaudeEvent; sessionId: string; payload: unknown }
  | { source: 'codex'; event: 'notify'; sessionId: string; payload: unknown };

const MAX_BODY = 1024 * 1024;
const ROUTE = /^\/(?:claude\/(status|prompt|tool|stop|notification)|codex\/(notify))$/;

function readBody(request: IncomingMessage): Promise<string | undefined> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        resolve(undefined);
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', () => resolve(undefined));
  });
}

function authorized(header: string | undefined, token: string): boolean {
  const expected = Buffer.from(`Bearer ${token}`);
  const given = Buffer.from(header ?? '');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** A local endpoint for hooks and notify commands of the CLIs the app started. Only answers with the app's token. */
export async function startHookServer(
  token: string,
  onEvent: (event: HookEvent) => void,
): Promise<{ port: number; close(): Promise<void> }> {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const match = ROUTE.exec(url.pathname);
    const sessionId = url.searchParams.get('session') ?? '';
    if (request.method !== 'POST' || !match) {
      response.writeHead(404).end();
      return;
    }
    if (!authorized(request.headers.authorization, token)) {
      response.writeHead(401).end();
      return;
    }
    const body = await readBody(request);
    if (body === undefined || !/^[1-9]\d{0,15}$/.test(sessionId)) {
      response.writeHead(400).end();
      return;
    }
    let payload: unknown;
    try {
      payload = body ? JSON.parse(body) : null;
    } catch {
      response.writeHead(400).end();
      return;
    }
    response.writeHead(204).end();
    if (match[1]) onEvent({ source: 'claude', event: match[1] as ClaudeEvent, sessionId, payload });
    else onEvent({ source: 'codex', event: 'notify', sessionId, payload });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  return {
    port: (server.address() as AddressInfo).port,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
