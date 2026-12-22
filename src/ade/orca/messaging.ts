import { spawnSync } from 'node:child_process';
import { z } from 'zod';
import type { OrcaNotice } from '../../config/state/application-schema.js';

const sendDeadlineMs = 5_000;
const waitDeadlineMs = 12_000;
const id = z.string().trim().min(1);
const envelope = z.object({
  ok: z.boolean(),
  result: z.object({
    status: z.string(), receipt: z.object({ requestId: id, orcaSessionId: id }).optional(),
    requestId: id.optional(), orcaSessionId: id.optional(), reason: z.string().optional(),
    turn: z.string().optional(), outcome: z.string().optional(),
  }).optional(),
  error: z.object({
    code: z.string(), message: z.string().optional(),
    data: z.object({ orchestrationRequestId: id.optional(), requestId: id.optional() }).optional(),
  }).optional(),
});

const receiptFields = z.object({
  result: z.object({ receipt: z.object({ requestId: id.optional().catch(undefined) }).optional().catch(undefined) }).optional().catch(undefined),
  error: z.object({ data: z.object({
    orchestrationRequestId: id.optional().catch(undefined), requestId: id.optional().catch(undefined),
  }).optional().catch(undefined) }).optional().catch(undefined),
});

function decode(raw: string | null) {
  try { return JSON.parse(String(raw)) as unknown; }
  catch { return undefined; }
}

function invoke(cli: string, args: string[], deadline: number) {
  const process = spawnSync(cli, [...args, '--environment', 'local', '--json'], {
    encoding: 'utf8', timeout: deadline, killSignal: 'SIGKILL', maxBuffer: 1048576,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return decode(process.stdout) ?? decode(process.stderr);
}

type Reply = z.infer<typeof envelope>;
type Admission = OrcaNotice['admission'];

function admission(reply: Reply | undefined, sessionId: string): Admission {
  if (!reply) return 'unknown';
  if (reply.ok) {
    if (reply.result?.status === 'refused') return 'refused';
    if (reply.result?.status === 'accepted' && reply.result.receipt?.orcaSessionId === sessionId) return 'accepted';
  } else if (reply.error?.code === 'send_refused' || reply.error?.message?.endsWith(' Nothing was sent.')) {
    return 'refused';
  }
  return 'unknown';
}

export function sendOrcaChat(cli: string, sessionId: string, text: string): Pick<OrcaNotice, 'admission' | 'requestId'> {
  const raw = invoke(cli, ['agent', 'send', sessionId, text], sendDeadlineMs);
  const reply = envelope.safeParse(raw).data;
  const fields = receiptFields.safeParse(raw).data;
  const data = fields?.error?.data;
  const requestId = fields?.result?.receipt?.requestId ?? data?.orchestrationRequestId ?? data?.requestId;
  return { admission: admission(reply, sessionId), ...(requestId && { requestId }) };
}

export function observeOrcaChat(cli: string, notice: OrcaNotice & { requestId: string }): Required<Pick<OrcaNotice, 'admission' | 'turn'>> {
  const reply = envelope.safeParse(invoke(cli, ['agent', 'wait', notice.requestId, '--timeout', '1'], waitDeadlineMs)).data;
  if (!reply) return { admission: notice.admission, turn: 'pending' };
  const result = reply.result;
  if (!reply.ok || result?.requestId !== notice.requestId ||
    (result.orcaSessionId && result.orcaSessionId !== notice.recipient.sessionId)) {
    return { admission: notice.admission, turn: 'unknown' };
  }
  return turnOutcome(result, notice.admission);
}

function turnOutcome(result: NonNullable<Reply['result']>, admission: Admission): Required<Pick<OrcaNotice, 'admission' | 'turn'>> {
  if (result.status === 'timed_out') return { admission: 'accepted', turn: 'pending' };
  if (result.status === 'refused') {
    return result.reason === 'send_refused' ? { admission: 'refused', turn: 'unknown' } : { admission: 'accepted', turn: 'failed' };
  }
  if (result.status === 'done' && result.turn === 'own' && result.outcome === 'success') {
    return { admission: 'accepted', turn: 'succeeded' };
  }
  if (result.status === 'done' && (result.outcome === 'failure' || result.outcome === 'cancellation')) {
    return { admission: 'accepted', turn: 'failed' };
  }
  return { admission, turn: 'unknown' };
}
