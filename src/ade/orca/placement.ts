import type { BindingPlacement } from '../../config/state/schema.js';
import { z } from 'zod';
import { isAbsolute } from 'node:path';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { probe } from '../../onboarding/process.js';
import { orcaExecutable } from './executable.js';
import type { Session } from '../../model/session.js';

const deadlineMs = 3000;
const responseSchema = z.object({ ok: z.literal(true), result: z.unknown() });
const id = z.string().trim().min(1);
const dispatchSchema = z.object({ dispatch: z.object({
  id, task_id: id, creator_orca_session_id: id, assignee_orca_session_id: id,
}) });
const workerSchema = z.object({
  worker: z.object({
    dispatchId: id, worktreeId: id, agentTerminalHandle: id,
    startOptions: z.object({ mode: z.object({ mode: z.enum(['structured', 'terminal']) }) }),
  }),
  observation: z.object({ exactWorker: z.boolean(), addressable: z.boolean(), status: id.optional() }),
  projection: z.object({ resource: z.object({ releaseState: id.nullable().optional() }).optional() }).optional(),
});
const worktreeSchema = z.object({ worktree: z.object({
  id, projectId: id, path: id.refine(isAbsolute), head: id,
  // Orca 1.4.311 uses an empty branch for a detached worktree.
  branch: z.string().nullable().transform(branch => branch && branch !== 'HEAD' ? branch : null),
  hostId: z.literal('local'), isMainWorktree: z.literal(false), isBare: z.literal(false),
}) });
const agentSchema = z.object({
  kind: z.literal('chat'), orcaSessionId: id,
  places: z.tuple([z.object({ kind: z.literal('chat'), agent: z.literal('codex'), hostId: z.literal('local') })]),
});

type OrcaSession = Extract<Session, { backend: 'orca' }>;

function observed<T>(schema: z.ZodType<T>, args: string[], recovery: string): T {
  const cli = orcaExecutable(process.env);
  const output = cli && probe(cli, [...args, '--environment', 'local', '--json'], process.cwd(), deadlineMs);
  try { return schema.parse(responseSchema.parse(JSON.parse(output ?? '')).result); }
  catch { throw new VerbRefusal(recovery); }
}

export function verifyOrcaChat(session: OrcaSession) {
  if (session.surface !== 'chat' || session.launchRef) throw new VerbRefusal('Standalone Orca roles require a native Codex chat with no delegated launch reference');
  const agent = observed(agentSchema, ['agent', 'show', session.sessionId], 'Orca chat unobserved or ambiguous; inspect the native Codex chat and re-brief before binding');
  if (agent.orcaSessionId !== session.sessionId) throw new VerbRefusal('Orca chat session mismatch; reconcile the native chat before binding');
}

export function observeOrcaWorker(session: OrcaSession, parent: string) {
  const launch = session.launchRef;
  if (!launch?.lookupId) throw new VerbRefusal('Orca worker placement requires both dispatch ID and task lookup ID');
  const { dispatch } = observed(dispatchSchema, ['orchestration', 'dispatch-show', '--task', launch.lookupId, '--full'],
    'Orca placement pending or unobserved; inspect dispatch-show and the original request receipt before retrying the launch');
  if (dispatch.id !== launch.id || dispatch.task_id !== launch.lookupId) throw new VerbRefusal('Orca dispatch or task ID mismatch; reconcile the saved launch handoff');
  if (dispatch.creator_orca_session_id !== parent || dispatch.assignee_orca_session_id !== session.sessionId) {
    throw new VerbRefusal('Orca dispatch parent or assignee session mismatch; reconcile the saved launch handoff');
  }
  const readback = observed(workerSchema, ['orchestration', 'worker-show', '--dispatch', launch.id, '--full'],
    'Orca worker receipt is unobserved; inspect worker-show before rebinding or replacing it');
  requireExactWorker(readback);
  const { worker } = readback;
  if (worker.dispatchId !== launch.id) throw new VerbRefusal('Orca worker projection dispatch mismatch; reconcile the saved launch handoff');
  const surface = worker.startOptions.mode.mode === 'structured' ? 'chat' : 'terminal';
  if (surface !== session.surface) throw new VerbRefusal(`Orca worker surface mismatch: observed ${surface}; reconcile the binding with the existing dispatch`);
  const { worktree } = observed(worktreeSchema, ['worktree', 'show', '--worktree', `id:${worker.worktreeId}`],
    'Orca worktree unobserved or pending; inspect worktree show before binding');
  if (worktree.id !== worker.worktreeId) throw new VerbRefusal('Orca worktree ID mismatch; reconcile the saved launch handoff');
  return { worktree, terminalHandle: worker.agentTerminalHandle };
}

function requireExactWorker(readback: z.infer<typeof workerSchema>) {
  const { observation, projection } = readback;
  if (projection?.resource?.releaseState === 'released') throw new VerbRefusal('Orca worker was released; reconcile the retained dispatch before replacing it');
  if (observation.exactWorker && observation.addressable) return;
  if (observation.status === 'exited') throw new VerbRefusal('Orca worker stopped; reconcile the dispatch before replacing it');
  throw new VerbRefusal('Orca worker placement remains unobserved; inspect the existing dispatch before retrying');
}

export function verifyOrcaPlacement(placement: BindingPlacement, session: OrcaSession) {
  if (placement.kind === 'standalone') return verifyOrcaChat(session);
  const expected = placement.orca;
  if (!expected) throw new VerbRefusal('Orca delegate binding requires an exact checkout, branch, SHA and work cycle in the launch handoff');
  const { worktree, terminalHandle } = observeOrcaWorker(session, placement.parentThreadId);
  if (terminalHandle === session.sessionId) throw new VerbRefusal('A terminal handle cannot serve as an Orca session ID');
  const cwd = expected.checkout;
  const git = (args: string[]) => probe('git', args, cwd, deadlineMs);
  if (worktree.path !== cwd || git(['rev-parse', '--show-toplevel']) !== cwd) throw new VerbRefusal('Orca checkout path mismatch; reconcile the launch handoff');
  if (worktree.head !== expected.sha || git(['rev-parse', 'HEAD']) !== expected.sha) throw new VerbRefusal('Orca checkout SHA mismatch; reconcile the launch handoff');
  if (worktree.branch !== expected.branch
    || (git(['symbolic-ref', '--quiet', 'HEAD']) ?? null) !== expected.branch) throw new VerbRefusal('Orca checkout branch mismatch; reconcile the launch handoff');
  return { terminalHandle, projectId: worktree.projectId };
}
