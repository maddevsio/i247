import { z } from 'zod';
import { t3Json, t3Protocol, t3ReadRequest, t3ReadTimeoutMs, t3Refusal } from './t3-read-transport.js';

const requestId = '1';
const exitSchema = z.object({
  _tag: z.string(), value: z.unknown().optional(),
  cause: z.array(z.object({ _tag: z.string(), error: z.object({ _tag: z.string() }).optional() })).optional(),
});
const framesSchema = z.array(z.object({
  _tag: z.string(), requestId: z.string().optional(), values: z.array(z.unknown()).optional(), exit: exitSchema.optional(),
}));
const ticketSchema = z.object({ ticket: z.string().min(1) });

type ScheduleRequest =
  | { tag: 'scheduledTasks.subscribe'; payload: Record<string, never> }
  | { tag: 'scheduledTasks.upsert' | 'scheduledTasks.setEnabled'; payload: object };

function resultFrame(data: unknown, reading: boolean) {
  if (typeof data !== 'string') throw t3Refusal('INCOMPATIBLE', 'schedule subscription must use text frames');
  const frames = framesSchema.safeParse([t3Json(data, 'the schedule RPC')].flat());
  if (!frames.success) throw t3Refusal('INCOMPATIBLE', 'invalid schedule RPC frame');
  for (const frame of frames.data) {
    if (['Defect', 'ClientProtocolError'].includes(frame._tag)) throw t3Refusal('INCOMPATIBLE', 'schedule RPC protocol error');
    if (frame.requestId !== requestId) continue;
    if (frame._tag === 'Exit') return exitResult(frame.exit, reading);
    if (reading && frame._tag === 'Chunk' && frame.values?.length) return frame.values[0];
  }
}

function exitResult(exit: z.infer<typeof exitSchema> | undefined, reading: boolean) {
  if (exit?.cause?.some(reason => reason.error?._tag === 'EnvironmentAuthorizationError')) {
    throw t3Refusal('AUTH_FAILED', `T3 denied orchestration:${reading ? 'read' : 'operate'} permission`);
  }
  if (!reading && exit?._tag === 'Success' && exit.value !== undefined) return exit.value;
  throw t3Refusal('INCOMPATIBLE', reading ? 'schedule subscription ended before a snapshot' : 'T3 rejected the schedule write or returned an invalid receipt');
}

function exchange(url: URL, request: ScheduleRequest) {
  const reading = request.tag === 'scheduledTasks.subscribe';
  return new Promise<unknown>((resolve, reject) => {
    const socket = new WebSocket(url);
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const disconnect = () => finish(() => reject(t3Refusal('DISCONNECTED', 'schedule subscription closed or timed out')));
    const timer = setTimeout(disconnect, t3ReadTimeoutMs);
    function finish(settle: () => void) {
      clearTimeout(timer);
      listeners.abort();
      socket.close();
      settle();
    }
    socket.addEventListener('close', disconnect, options);
    socket.addEventListener('error', disconnect, options);
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ _tag: 'Request', id: requestId, ...request, headers: [] }));
    }, options);
    socket.addEventListener('message', event => {
      try {
        const snapshot = resultFrame(event.data, reading);
        if (snapshot !== undefined) finish(() => resolve(snapshot));
      } catch (error) { finish(() => reject(error)); }
    }, options);
  });
}

export async function t3ScheduleRequest(origin: URL, token: string, request: ScheduleRequest) {
  const issued = ticketSchema.safeParse(await t3ReadRequest(origin, '/api/auth/websocket-ticket', token, 'POST'));
  if (!issued.success) throw t3Refusal('AUTH_FAILED', 'the server did not issue a WebSocket ticket');
  const url = new URL('/ws', origin);
  url.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('orchestrationProtocol', String(t3Protocol));
  url.searchParams.set('wsTicket', issued.data.ticket);
  return exchange(url, request);
}
