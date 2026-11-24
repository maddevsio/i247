import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import type { RequestOptions } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';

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

const origin = 'http://127.0.0.1:3773';
const threadId = 'mcp:launch:thread%2Fid';
const requestedAt = '2026-11-24T19:00:00.000Z';
const descriptor = { environmentId: 'local-t3', serverVersion: '0.1.11', orchestrationProtocolVersion: 2 };
const session = { sessionId: 'session-fixture', token: 'private-bearer-fixture' };
const ticket = 'private-ws-ticket-fixture';
const threadPath = `/api/orchestration/threads/${encodeURIComponent(threadId)}/bounded`;
const chunk = (value: unknown) => ({ _tag: 'Chunk', requestId: '1', values: [value] });
const emptySchedule = { tasks: [], timeZone: 'Europe/Moscow' };
const emptyQueue = { snapshotSequence: 12, projection: { thread: { id: threadId }, runs: [] } };

const http = vi.fn<(url: URL, options: RequestOptions) => Promise<Response>>();
const send = vi.fn();
const createSocket = vi.fn<(url: URL, socket: Socket) => void>();
const close = vi.fn();
const frame = (socket: Socket, data: unknown) => socket.dispatchEvent(new MessageEvent('message', { data }));

function requestToT3(url: URL, options: RequestOptions, respond: (response: Readable) => void) {
  const outgoing = new EventEmitter();
  return Object.assign(outgoing, { end: () => {
    void http(url, options).then(async response => {
      const body = Buffer.from(await response.arrayBuffer());
      respond(Object.assign(Readable.from([body]), { statusCode: response.status }));
    }).catch((error: unknown) => outgoing.emit('error', error));
  } });
}

class Socket extends EventTarget {
  constructor(url: URL) {
    super();
    createSocket(url, this);
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }

  send(data: string) { send(JSON.parse(data), this); }
  close() { close(); this.dispatchEvent(new Event('close')); }
}

let root: string;
let path: string;
let output: string;
let descriptorResult: () => Response;
let threadResult: () => Response;
let ticketResult: () => Response;

async function runtime(at = origin) {
  await writeFile(path, JSON.stringify({ version: 1, origin: at }));
}

async function cli(args: string[] = ['--format', 'json']) {
  await runCli(['observe-orchestration', '--quiet', ...args], text => { output += text; });
}

function sessionResult(method: string | undefined, callback: NativeCallback) {
  callback(null, method === 'issue' ? JSON.stringify(session) : '');
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'i247-t3-observe-'));
  userHome.mockReturnValue(root);
  await mkdir(join(root, 'userdata'));
  path = join(root, 'userdata', 'server-runtime.json');
  await runtime();
  output = '';
  descriptorResult = () => Response.json(descriptor);
  threadResult = () => Response.json(emptyQueue);
  ticketResult = () => Response.json({ ticket });
  vi.stubEnv('T3CODE_HOME', root);
  vi.stubEnv('T3CODE_CLI_PATH', '/fixture/native-t3');
  vi.stubGlobal('WebSocket', Socket);
  native.mockImplementation((_file, args: string[], _options, callback) => sessionResult(args[2], callback));
  send.mockImplementation((_data, socket: Socket) => frame(socket, JSON.stringify(chunk(emptySchedule))));
  http.mockImplementation(async url => {
    switch (new URL(String(url)).pathname) {
      case '/.well-known/t3/environment': return descriptorResult();
      case '/api/auth/websocket-ticket': return ticketResult();
      case threadPath: return threadResult();
      default: throw new Error('unexpected request');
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

describe('schedule observation', () => {
  it('reads the first matching snapshot over a fresh ticket and revokes its scoped session', async () => {
    const fields = { title: 'Wake', prompt: 'Inspect', enabled: false, projectId: 'project', threadId };
    const tasks = [
      { ...fields, id: 'interval', schedule: { type: 'interval', everyMs: 300000 } },
      { ...fields, id: 'fixed', threadId: null, schedule: { type: 'fixed_time', timeOfDay: '12:30', weekdays: [1, 5] } },
    ];
    send.mockImplementation((_data, socket: Socket) => frame(socket, JSON.stringify([
      { ...chunk({ tasks: [] }), requestId: 'another-request' },
      { _tag: 'Chunk', requestId: '1', values: [] },
      chunk({ ...emptySchedule, tasks }),
      chunk(emptySchedule),
    ])));
    await cli();
    expect(JSON.parse(output)).toMatchObject({ ...descriptor, kind: 't3-schedules', timeZone: emptySchedule.timeZone, tasks });
    expect(native.mock.calls[0]!.slice(0, 2)).toEqual(['/fixture/native-t3', [
      'auth', 'session', 'issue', '--scope', 'orchestration:read', '--ttl', '2m', '--label', 'i247 read', '--json', '--base-dir', root,
    ]]);
    expect(native.mock.calls[1]?.[1]).toEqual(['auth', 'session', 'revoke', session.sessionId, '--base-dir', root]);
    expect(http).toHaveBeenNthCalledWith(2, new URL('/api/auth/websocket-ticket', origin), expect.objectContaining({
      method: 'POST', agent: false, headers: {
        authorization: `Bearer ${session.token}`, 'x-t3-orchestration-protocol': '2',
      },
    }));
    expect(http.mock.calls[1]?.[1].signal).toBeInstanceOf(AbortSignal);
    const socketUrl = createSocket.mock.calls[0]![0];
    expect([socketUrl.protocol, socketUrl.pathname, socketUrl.searchParams.get('wsTicket'), socketUrl.searchParams.get('orchestrationProtocol')])
      .toEqual(['ws:', '/ws', ticket, '2']);
    expect(send).toHaveBeenCalledWith({ _tag: 'Request', id: '1', tag: 'scheduledTasks.subscribe', headers: [], payload: {} }, expect.any(Socket));
    expect(close).toHaveBeenCalledTimes(1);
    expect(output).not.toContain(session.token);
    expect(output).not.toContain(ticket);
  });

  it('renders an empty snapshot', async () => {
    await cli([]);
    expect(output).toContain('Orchestrator V2) · 0 schedules');
  });
});

describe('schedule subscription failures', () => {
  it.each([
    ['corrupt JSON', '{'],
    ['unsupported binary', new ArrayBuffer(0)],
    ['invalid frame', JSON.stringify(null)],
    ['protocol error', JSON.stringify({ _tag: 'Defect', defect: ticket })],
    ['early exit', JSON.stringify({ _tag: 'Exit', requestId: '1' })],
    ['invalid snapshot', JSON.stringify(chunk({ timeZone: emptySchedule.timeZone }))],
  ])('refuses %s without returning schedule data', async (_label, data) => {
    send.mockImplementation((_request, socket: Socket) => frame(socket, data));
    await expect(cli()).rejects.toThrow(/^T3_INCOMPATIBLE:/);
    expect(output).toBe('');
    expect(close).toHaveBeenCalledTimes(1);
    expect(native).toHaveBeenCalledTimes(2);
  });

  it.each(['error', 'close'])('reports a disconnect on socket %s and reads fresh after reconnect', async event => {
    send.mockImplementationOnce((_request, socket: Socket) => socket.dispatchEvent(new Event(event)));
    await expect(cli()).rejects.toThrow(/^T3_DISCONNECTED:/);
    const newOrigin = 'http://127.0.0.1:3884';
    await runtime(newOrigin);
    await cli();
    expect(JSON.parse(output)).toMatchObject({ tasks: [] });
    expect(createSocket.mock.calls.map(([url]) => url.host)).toEqual(['127.0.0.1:3773', '127.0.0.1:3884']);
    expect(native).toHaveBeenCalledTimes(4);
  });

  it('times out when the subscription does not send a snapshot', async () => {
    vi.useFakeTimers();
    let sent!: () => void;
    const opened = new Promise<void>(resolve => { sent = resolve; });
    send.mockImplementationOnce(sent);
    const failed = expect(cli()).rejects.toThrow(/^T3_DISCONNECTED:.*timed out/);
    await opened;
    await vi.advanceTimersByTimeAsync(5000);
    await failed;
    expect(close).toHaveBeenCalledOnce();
  });
});

describe('actual thread queue', () => {
  it('uses the complete run list and honors server order, including held entries', async () => {
    const run = (id: string, ordinal: number, fields: object) => ({ id, ordinal, requestedAt, status: 'queued', ...fields });
    const runs = [
      run('active', 1, { status: 'running', queuePosition: 0 }), run('fallback', 5, { queuePosition: null }),
      run('held', 2, { queuePosition: 3, queueHeld: true }),
      run('first', 3, { queuePosition: 2, userMessageId: 'message-1' }), run('second', 4, { queuePosition: 2 }),
      run('last', 6, {}),
    ];
    threadResult = () => Response.json({ ...emptyQueue, projection: { thread: { id: threadId }, runs }, hasMoreHistory: true });
    await cli(['--thread', threadId, '--format', 'json']);
    expect(JSON.parse(output)).toMatchObject({
      kind: 't3-queue', threadId, snapshotSequence: 12, queue: [
        { runId: 'first', held: false, requestedAt, userMessageId: 'message-1' },
        { runId: 'second', held: false, requestedAt, userMessageId: null },
        { runId: 'held', held: true, requestedAt, userMessageId: null },
        { runId: 'fallback', held: false, requestedAt, userMessageId: null },
        { runId: 'last', held: false, requestedAt, userMessageId: null },
      ],
    });
    expect(http.mock.calls.map(([url]) => (url as URL).pathname)).toEqual(['/.well-known/t3/environment', threadPath]);
    expect(createSocket).not.toHaveBeenCalled();
  });

  it('renders zero only for a valid empty run list', async () => {
    await cli(['--thread', threadId]);
    expect(output).toContain('0 queued runs');
  });

  it.each([
    { ...emptyQueue, projection: { thread: { id: threadId } } },
    { ...emptyQueue, projection: { ...emptyQueue.projection, thread: { id: 'wrong' } } },
  ])('refuses an incomplete or mismatched thread projection', async projection => {
    threadResult = () => Response.json(projection);
    await expect(cli(['--thread', threadId])).rejects.toThrow(/^T3_INCOMPATIBLE:/);
  });

  it.each([[401, 'AUTH_FAILED'], [403, 'AUTH_FAILED'], [404, 'THREAD_NOT_FOUND'], [426, 'INCOMPATIBLE']])(
    'maps HTTP %s to %s without exposing response details', async (status, code) => {
      threadResult = () => new Response(session.token, { status });
      await expect(cli(['--thread', threadId])).rejects.toThrow(`T3_${code}:`);
      expect(output).toBe('');
    },
  );

  it('reports an interrupted HTTP read', async () => {
    http.mockRejectedValueOnce(new Error('connection refused'));
    await expect(cli(['--thread', threadId])).rejects.toThrow(/^T3_UNAVAILABLE:/);
    http.mockImplementationOnce(async () => Response.json(descriptor)).mockRejectedValueOnce(new Error(session.token));
    await expect(cli(['--thread', threadId])).rejects.toThrow(/^T3_DISCONNECTED: request failed or timed out$/);
  });

  it('refuses a redirect without forwarding the bearer to its destination', async () => {
    threadResult = () => Response.redirect('https://example.com/redirect');
    await expect(cli(['--thread', threadId])).rejects.toThrow(/^T3_INCOMPATIBLE: read endpoint returned HTTP 302$/);
    expect(http).toHaveBeenCalledTimes(2);
  });
});

describe('discovery and authentication', () => {
  it('discovers the default home with the native command and uses WSS for TLS', async () => {
    const home = join(root, '.t3');
    await mkdir(join(home, 'userdata'), { recursive: true });
    path = join(home, 'userdata', 'server-runtime.json');
    await runtime('https://[::1]:3773');
    vi.stubEnv('T3CODE_HOME', undefined);
    vi.stubEnv('T3CODE_CLI_PATH', undefined);
    await cli();
    expect(native.mock.calls[0]?.[1]).toContain(home);
    expect(createSocket.mock.calls[0]?.[0].protocol).toBe('wss:');
  });

  it('refuses an extra positional', async () => {
    await expect(cli(['other'])).rejects.toThrow('Usage: i247 observe-orchestration');
  });

  it('does not authenticate without a runtime file', async () => {
    await rm(path);
    await expect(cli()).rejects.toThrow(/^T3_UNAVAILABLE:/);
    expect(http).not.toHaveBeenCalled();
    expect(native).not.toHaveBeenCalled();
  });

  it.each(['{', '{"version":9,"origin":"http://127.0.0.1:3773"}'])('refuses invalid runtime data', async data => {
    await writeFile(path, data);
    await expect(cli()).rejects.toThrow(/^T3_INCOMPATIBLE:/);
    expect(http).not.toHaveBeenCalled();
  });

  it.each(['http://t3.example.com', 'http://127.0.0.1:3773/path', 'ftp://127.0.0.1'])('refuses unsupported origin %s', async at => {
    await runtime(at);
    await expect(cli()).rejects.toThrow(/^T3_INCOMPATIBLE:.*loopback/);
    expect(native).not.toHaveBeenCalled();
  });

  it.each([
    () => new Response('not found', { status: 404 }),
    () => Response.json({ ...descriptor, orchestrationProtocolVersion: 1 }),
  ])('requires a V2 descriptor before requesting a credential', async response => {
    descriptorResult = response;
    await expect(cli()).rejects.toThrow(/^T3_INCOMPATIBLE:/);
    expect(native).not.toHaveBeenCalled();
  });

  it('does not report auth subprocess output or errors', async () => {
    native.mockImplementationOnce((_file, _args, _opts, callback) => callback(new Error(session.token)));
    await expect(cli()).rejects.toThrow(/^T3_AUTH_FAILED: native t3 could not issue a read session$/);
    expect(http).toHaveBeenCalledOnce();
  });

  it('rejects a malformed WebSocket ticket', async () => {
    ticketResult = () => Response.json({ token: session.token });
    await expect(cli()).rejects.toThrow(/^T3_AUTH_FAILED: the server did not issue a WebSocket ticket$/);
    expect(native).toHaveBeenCalledTimes(2);
  });

  it('retains the initial read result if native revoke is unavailable', async () => {
    native.mockImplementationOnce((_file, _args, _opts, callback) => sessionResult('issue', callback));
    native.mockImplementationOnce((_file, _args, _opts, callback) => callback(new Error('revoke failed')));
    await cli();
    expect(JSON.parse(output)).toMatchObject({ tasks: [] });
    expect(output).not.toContain(session.token);
  });
});
