import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import type { RequestOptions } from 'node:http';
import { afterEach, beforeEach, vi } from 'vitest';

type NativeCallback = (error: Error | null, stdout?: string) => void;
const native = vi.hoisted(() => vi.fn<(file: string, args: string[], options: object, callback: NativeCallback) => void>());
const userHome = vi.hoisted(() => vi.fn());
vi.mock('node:os', async importOriginal => ({
  ...await importOriginal<typeof import('node:os')>(),
  homedir: userHome,
}));
vi.mock('node:child_process', async importOriginal => {
  Object.defineProperty(native, Symbol.for('nodejs.util.promisify.custom'), {
    value: (file: string, args: string[], options: object) => new Promise((resolve, reject) => {
      native(file, args, options, (error, stdout) => error ? reject(error) : resolve({ stdout }));
    }),
  });
  return { ...await importOriginal<typeof import('node:child_process')>(), execFile: native };
});
vi.mock('node:http', async importOriginal => ({
  ...await importOriginal<typeof import('node:http')>(), request: requestToT3,
}));
vi.mock('node:https', async importOriginal => ({
  ...await importOriginal<typeof import('node:https')>(), request: requestToT3,
}));

export const origin = 'http://127.0.0.1:3773';
export const threadId = 'mcp:launch:thread%2Fid';
export const requestedAt = '2026-11-24T19:00:00.000Z';
export const descriptor = { environmentId: 'local-t3', serverVersion: '0.1.11', orchestrationProtocolVersion: 2 };
export let session: { sessionId: string; token: string };
export const ticket = 'private-ws-ticket-fixture';
export const threadPath = `/api/orchestration/threads/${encodeURIComponent(threadId)}/bounded`;
export const projectedThread = (id: string) => ({ id, archivedAt: null, deletedAt: null });
export const chunk = (value: unknown) => ({ _tag: 'Chunk', requestId: '1', values: [value] });
export const exitSuccess = (value: unknown) => JSON.stringify({ _tag: 'Exit', requestId: '1', exit: { _tag: 'Success', value } });
export const emptySchedule = { tasks: [], timeZone: 'Europe/Moscow' };
export const emptyQueue = { snapshotSequence: 12, projection: { thread: { id: threadId }, runs: [] } };

export const http = vi.fn<(url: URL, options: RequestOptions) => Promise<Response>>();
export const send = vi.fn<(data: unknown, socket: Socket) => void>();
export const createSocket = vi.fn<(url: URL, socket: Socket) => void>();
export const close = vi.fn();
export const frame = (socket: Socket, data: unknown) => socket.dispatchEvent(new MessageEvent('message', { data }));

function requestToT3(url: URL, options: RequestOptions, respond: (response: Readable) => void) {
  const outgoing = new EventEmitter();
  return Object.assign(outgoing, { end: () => {
    void http(url, options).then(async response => {
      const body = Buffer.from(await response.arrayBuffer());
      respond(Object.assign(Readable.from([body]), { statusCode: response.status }));
    }).catch((error: unknown) => outgoing.emit('error', error));
  } });
}

export class Socket extends EventTarget {
  constructor(url: URL) {
    super();
    createSocket(url, this);
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }

  send(data: string) { send(JSON.parse(data), this); }
  close() { close(); this.dispatchEvent(new Event('close')); }
}

export let root: string;
export let path: string;
export let output: string;
export const reply: { descriptor: () => Response; thread: (threadId: string) => Response; ticket: () => Response } = {
  descriptor: () => Response.json(descriptor),
  thread: () => Response.json(emptyQueue),
  ticket: () => Response.json({ ticket }),
};

export function setRuntimePath(newPath: string) { path = newPath; }

export async function runtime(at = origin) {
  await writeFile(path, JSON.stringify({ version: 1, origin: at }));
}

export async function cli(args: string[] = ['--format', 'json']) {
  const { runCli } = await import('../../../src/cli/cli.js');
  await runCli(['observe-orchestration', '--quiet', ...args], text => { output += text; });
}

export function sessionResult(method: string | undefined, callback: NativeCallback) {
  callback(null, method === 'issue' ? JSON.stringify(session) : '');
}

beforeEach(async () => {
  session = { sessionId: 'session-fixture', token: randomUUID() };
  root = await mkdtemp(join(tmpdir(), 'i247-t3-observe-'));
  userHome.mockReturnValue(root);
  await mkdir(join(root, 'userdata'));
  path = join(root, 'userdata', 'server-runtime.json');
  await runtime();
  output = '';
  reply.descriptor = () => Response.json(descriptor);
  reply.thread = () => Response.json(emptyQueue);
  reply.ticket = () => Response.json({ ticket });
  vi.stubEnv('T3CODE_HOME', root);
  vi.stubEnv('T3CODE_CLI_PATH', '/fixture/native-t3');
  vi.stubGlobal('WebSocket', Socket);
  native.mockImplementation((_file, args: string[], _options, callback) => sessionResult(args[2], callback));
  send.mockImplementation((_data, socket: Socket) => frame(socket, JSON.stringify(chunk(emptySchedule))));
  http.mockImplementation(async url => {
    const pathname = url.pathname;
    switch (pathname) {
      case '/.well-known/t3/environment': return reply.descriptor();
      case '/api/auth/websocket-ticket': return reply.ticket();
      default: {
        const thread = /^\/api\/orchestration\/threads\/([^/]+)\/bounded$/.exec(pathname);
        if (thread) return reply.thread(decodeURIComponent(thread[1]));
        throw new Error('unexpected request');
      }
    }
  });
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  await rm(root, { recursive: true, force: true });
});

export { native };
