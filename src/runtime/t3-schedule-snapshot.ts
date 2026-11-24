import { z } from 'zod';
import { t3Json, t3Protocol, t3ReadRequest, t3ReadTimeoutMs, t3Refusal } from './t3-read-transport.js';

const requestId = '1';
const framesSchema = z.array(z.object({ _tag: z.string(), requestId: z.string().optional(), values: z.array(z.unknown()).optional() }));
const ticketSchema = z.object({ ticket: z.string().min(1) });

function initialChunk(data: unknown) {
  if (typeof data !== 'string') throw t3Refusal('INCOMPATIBLE', 'schedule subscription must use text frames');
  const frames = framesSchema.safeParse([t3Json(data, 'the schedule subscription')].flat());
  if (!frames.success) throw t3Refusal('INCOMPATIBLE', 'invalid schedule subscription frame');
  for (const frame of frames.data) {
    if (['Defect', 'ClientProtocolError'].includes(frame._tag) || (frame.requestId === requestId && frame._tag === 'Exit')) {
      throw t3Refusal('INCOMPATIBLE', 'schedule subscription ended before a snapshot');
    }
    if (frame._tag === 'Chunk' && frame.requestId === requestId && frame.values?.length) return frame.values[0];
  }
}

function subscribe(url: URL) {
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
      socket.send(JSON.stringify({ _tag: 'Request', id: requestId, tag: 'scheduledTasks.subscribe', headers: [], payload: {} }));
    }, options);
    socket.addEventListener('message', event => {
      try {
        const snapshot = initialChunk(event.data);
        if (snapshot !== undefined) finish(() => resolve(snapshot));
      } catch (error) { finish(() => reject(error)); }
    }, options);
  });
}

export async function readT3ScheduleSnapshot(origin: URL, token: string) {
  const issued = ticketSchema.safeParse(await t3ReadRequest(origin, '/api/auth/websocket-ticket', token, 'POST'));
  if (!issued.success) throw t3Refusal('AUTH_FAILED', 'the server did not issue a WebSocket ticket');
  const url = new URL('/ws', origin);
  url.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('orchestrationProtocol', String(t3Protocol));
  url.searchParams.set('wsTicket', issued.data.ticket);
  return subscribe(url);
}
