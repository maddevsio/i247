import { z } from 'zod';
import { t3Json, t3Protocol, t3ReadRequest, t3ReadTimeoutMs, t3Refusal } from './read-transport.js';
import { VerbRefusal } from '../../model/verb-refusal.js';

const requestId = '1';
const exitSchema = z.object({
  _tag: z.string(), value: z.unknown().optional(),
  cause: z.array(z.object({ _tag: z.string(), error: z.looseObject({ _tag: z.string() }).optional() })).optional(),
});
const framesSchema = z.array(z.object({
  _tag: z.string(), requestId: z.string().optional(), values: z.array(z.unknown()).optional(), exit: exitSchema.optional(),
}));
const ticketSchema = z.object({ ticket: z.string().min(1) });
const dispatchDenial = z.object({
  _tag: z.literal('Failure'),
  cause: z.tuple([z.object({ _tag: z.literal('Fail'), error: z.object({ _tag: z.literal('EnvironmentAuthorizationError') }) })]),
});
const editRejection = z.object({
  _tag: z.literal('Failure'),
  cause: z.tuple([z.object({ _tag: z.literal('Fail'), error: z.object({
    _tag: z.literal('OrchestrationV2DispatchCommandError'), commandType: z.literal('queued-run.edit'), commandId: z.string(), detail: z.string(),
  }) })]),
});

/** The operation was refused before it could commit. */
export class T3DispatchRefused extends VerbRefusal {}

type DispatchCommand = { commandId: string; [key: string]: unknown } & (
  { type: 'message.dispatch' } | { type: 'queued-run.edit'; runId: string }
);
type OrchestrationRequest =
  | { tag: 'scheduledTasks.subscribe'; payload: Record<string, never> }
  | { tag: 'server.getConfig'; payload: Record<string, never> }
  | { tag: 'server.refreshProviders'; payload: { limitsOnly: true; fresh: true; instanceId?: string } }
  | { tag: 'scheduledTasks.upsert' | 'scheduledTasks.setEnabled'; payload: object }
  | { tag: 'orchestration.dispatchCommand'; payload: DispatchCommand };

function resultFrame(data: unknown, request: OrchestrationRequest) {
  if (typeof data !== 'string') throw t3Refusal('INCOMPATIBLE', 'T3 RPC must use text frames');
  const frames = framesSchema.safeParse([t3Json(data, 'the T3 RPC')].flat());
  if (!frames.success) throw t3Refusal('INCOMPATIBLE', 'invalid T3 RPC frame');
  const reading = request.tag === 'scheduledTasks.subscribe';
  for (const frame of frames.data) {
    if (['Defect', 'ClientProtocolError'].includes(frame._tag)) throw t3Refusal('INCOMPATIBLE', 'T3 RPC protocol error');
    if (frame.requestId !== requestId) continue;
    if (frame._tag === 'Exit') return exitResult(frame.exit, request);
    if (reading && frame._tag === 'Chunk' && frame.values?.length) return frame.values[0];
  }
}

function confirmDispatchRefusal(exit: unknown, command: DispatchCommand) {
  if (dispatchDenial.safeParse(exit).success) {
    throw new T3DispatchRefused('T3_AUTH_FAILED: T3 denied orchestration:operate permission');
  }
  if (command.type !== 'queued-run.edit') return;
  const result = editRejection.safeParse(exit);
  if (!result.success) return;
  const { commandId, detail } = result.data.cause[0].error;
  if (commandId === command.commandId && detail === `Run ${command.runId} is not queued.`) {
    throw new T3DispatchRefused('T3 no longer has the run queued. The digest can retry on the next due pass.');
  }
}

function exitResult(exit: z.infer<typeof exitSchema> | undefined, request: OrchestrationRequest) {
  const { tag } = request;
  const reading = tag === 'scheduledTasks.subscribe';
  if (tag === 'orchestration.dispatchCommand') confirmDispatchRefusal(exit, request.payload);
  if (exit?.cause?.some(reason => reason.error?._tag === 'EnvironmentAuthorizationError')) {
    const access = reading || tag === 'server.getConfig' ? 'read' : 'operate';
    throw t3Refusal('AUTH_FAILED', `T3 denied orchestration:${access} permission`);
  }
  if (!reading && exit?._tag === 'Success' && exit.value !== undefined) return exit.value;
  if (reading) throw t3Refusal('INCOMPATIBLE', 'schedule subscription ended before a snapshot');
  if (tag === 'server.getConfig' || tag === 'server.refreshProviders') {
    throw t3Refusal('INCOMPATIBLE', `T3 rejected ${tag} or returned an invalid response`);
  }
  const operation = tag === 'orchestration.dispatchCommand' ? 'message dispatch' : 'schedule write';
  throw t3Refusal('INCOMPATIBLE', `T3 rejected the ${operation} or returned an invalid receipt`);
}

function exchange(url: URL, request: OrchestrationRequest, beforeDispatch?: () => void) {
  return new Promise<unknown>((resolve, reject) => {
    const socket = new WebSocket(url);
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const disconnect = () => finish(() => reject(t3Refusal('DISCONNECTED', 'T3 RPC closed or timed out')));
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
      try {
        beforeDispatch?.();
        socket.send(JSON.stringify({ _tag: 'Request', id: requestId, ...request, headers: [] }));
      } catch (error) { finish(() => reject(error)); }
    }, options);
    socket.addEventListener('message', event => {
      try {
        const snapshot = resultFrame(event.data, request);
        if (snapshot !== undefined) finish(() => resolve(snapshot));
      } catch (error) { finish(() => reject(error)); }
    }, options);
  });
}

export async function t3OrchestrationRequest(origin: URL, token: string, request: OrchestrationRequest, beforeDispatch?: () => void) {
  const issued = ticketSchema.safeParse(await t3ReadRequest(origin, '/api/auth/websocket-ticket', token, 'POST'));
  if (!issued.success) throw t3Refusal('AUTH_FAILED', 'the server did not issue a WebSocket ticket');
  const url = new URL('/ws', origin);
  url.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('orchestrationProtocol', String(t3Protocol));
  url.searchParams.set('wsTicket', issued.data.ticket);
  return exchange(url, request, beforeDispatch);
}
