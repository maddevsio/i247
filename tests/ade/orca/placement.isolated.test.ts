import { beforeEach, expect, it, vi } from 'vitest';
import { observeOrcaWorker, verifyOrcaChat, verifyOrcaPlacement } from '../../../src/ade/orca/placement.js';
import { registerBinding, sessionBindingKey } from '../../../src/config/state/bindings.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { verifyOrcaAssignment, verifyOrcaWorkerWrite } from '../../../src/task/orca-assignment.js';
import { delegatedInstallation } from '../../fixtures/configuration/state-installation.js';
import { orcaExecutable } from '../../../src/ade/orca/executable.js';
import { probe } from '../../../src/onboarding/process.js';

vi.mock('../../../src/ade/orca/executable.js', () => ({ orcaExecutable: vi.fn() }));
vi.mock('../../../src/onboarding/process.js', () => ({ probe: vi.fn() }));

const read = vi.mocked(probe);
const dispatch = { id: 'ctx_1', task_id: 'task_1', creator_orca_session_id: 'parent', assignee_orca_session_id: 'worker' };
const worker = { dispatchId: 'ctx_1', worktreeId: 'repo::/worker', agentTerminalHandle: 'terminal', startOptions: { mode: { mode: 'terminal' } } };
const worktree = { id: worker.worktreeId, projectId: 'github:org/repo', path: '/worker', head: 'abc',
  branch: 'refs/heads/work', hostId: 'local', isMainWorktree: false, isBare: false };
const session = { backend: 'orca', sessionId: 'worker', surface: 'terminal',
  launchRef: { id: 'ctx_1', lookupId: 'task_1' } } as const;
const receipt = (result: unknown) => JSON.stringify({ ok: true, result });
const workerReceipt = { worker, observation: { exactWorker: true, addressable: true } };

beforeEach(() => {
  read.mockReset();
  vi.mocked(orcaExecutable).mockReturnValue('/orca-ide');
});

it('reads the native dispatch and links its exact worker to the local worktree', () => {
  read.mockReturnValueOnce(receipt({ dispatch })).mockReturnValueOnce(receipt(workerReceipt)).mockReturnValueOnce(receipt({ worktree }));
  expect(observeOrcaWorker(session, 'parent')).toEqual({ worktree, terminalHandle: 'terminal' });
  expect(read.mock.calls.map(call => call[1])).toEqual([
    ['orchestration', 'dispatch-show', '--task', 'task_1', '--full', '--environment', 'local', '--json'],
    ['orchestration', 'worker-show', '--dispatch', 'ctx_1', '--full', '--environment', 'local', '--json'],
    ['worktree', 'show', '--worktree', 'id:repo::/worker', '--environment', 'local', '--json'],
  ]);
});

it.each([
  [{ ...dispatch, assignee_orca_session_id: undefined }, 'pending'],
  [{ ...dispatch, creator_orca_session_id: 'other' }, 'parent or assignee'],
  [{ ...dispatch, id: 'ctx_other' }, 'dispatch or task ID mismatch'],
])('refuses unsafe dispatch readback %j', (record, reason) => {
  read.mockReturnValueOnce(receipt({ dispatch: record }));
  expect(() => observeOrcaWorker(session, 'parent')).toThrow(reason);
  expect(read).toHaveBeenCalledTimes(1);
});

it.each([
  [{ resource: { releaseState: 'released' } }, 'exited', 'was released'],
  [undefined, 'exited', 'worker stopped'],
  [undefined, 'unknown', 'remains unobserved'],
])('does not read a checkout when the worker is %s', (projection, status, reason) => {
  read.mockReturnValueOnce(receipt({ dispatch })).mockReturnValueOnce(receipt({
    ...workerReceipt, projection, observation: { exactWorker: true, addressable: false, status },
  }));
  expect(() => observeOrcaWorker(session, 'parent')).toThrow(reason);
  expect(read).toHaveBeenCalledTimes(2);
});

it('requires a unique local native chat for a standalone Orca binding', () => {
  const place = { kind: 'chat', agent: 'codex', hostId: 'local' };
  const chat = { backend: 'orca', sessionId: 'parent', surface: 'chat' } as const;
  read.mockReturnValueOnce(receipt({ kind: 'chat', orcaSessionId: 'parent', places: [place] }));
  expect(() => verifyOrcaChat(chat)).not.toThrow();
  read.mockReturnValueOnce(receipt({ kind: 'chat', orcaSessionId: 'parent', places: [place, place] }));
  expect(() => verifyOrcaChat(chat)).toThrow('ambiguous');
});


it.each([
  [undefined, 'worker', undefined, 'lookup ID'],
  ['task_1', 'worker', { ...worker, dispatchId: 'different' }, 'projection dispatch mismatch'],
  ['task_1', 'worker', worker, 'worktree ID mismatch'],
])('refuses mismatched worker routing for lookup %s', (lookupId, sessionId, projection, message) => {
  read.mockReturnValueOnce(receipt({ dispatch })).mockReturnValueOnce(receipt({ ...workerReceipt, worker: projection }));
  read.mockReturnValueOnce(receipt({ worktree: { ...worktree, id: 'another-worktree' } }));
  expect(() => observeOrcaWorker({ ...session, sessionId, launchRef: { id: 'ctx_1', lookupId } }, 'parent')).toThrow(message);
});

it.each([
  [{ surface: 'terminal' } as const, 'require a native chat'],
  [{ launchRef: { id: 'ctx_1' } }, 'require a native chat'],
  [{ sessionId: 'different' }, 'session mismatch'],
])('refuses inconsistent standalone chat identity %j', (change, message) => {
  read.mockReturnValueOnce(receipt({ kind: 'chat', orcaSessionId: 'parent', places: [{ kind: 'chat', agent: 'codex', hostId: 'local' }] }));
  expect(() => verifyOrcaChat({ backend: 'orca', sessionId: 'parent', surface: 'chat', ...change })).toThrow(message);
});

const sha = 'a'.repeat(40);
const branch = 'refs/heads/work';
const checkout = { checkout: '/worker', branch, sha, workCycle: 1 };
const placement = { kind: 'delegate', role: 'implementer', task: '7', parentRole: 'coordinator', parentThreadId: 'parent', orca: checkout } as const;

it.each([
  [{}, ['/worker', sha, branch], null],
  [{ branch: 'HEAD' }, ['/worker', sha, undefined], null],
  [{ branch: '' }, ['/worker', sha, undefined], null],
  [{ branch: null }, ['/worker', sha, undefined], null],
  [{ path: '/elsewhere' }, [], 'path mismatch'],
  [{}, ['/elsewhere'], 'path mismatch'],
  [{ head: 'old' }, ['/worker'], 'SHA mismatch'],
  [{}, ['/worker', 'old'], 'SHA mismatch'],
  [{ branch: 'refs/heads/other' }, ['/worker', sha], 'branch mismatch'],
  [{}, ['/worker', sha, 'refs/heads/other'], 'branch mismatch'],
] as const)('compares Orca checkout %j with independent Git readback', (change, git, problem) => {
  const detached = 'branch' in change && (change.branch === 'HEAD' || !change.branch);
  read.mockReturnValueOnce(receipt({ dispatch })).mockReturnValueOnce(receipt(workerReceipt));
  read.mockReturnValueOnce(receipt({ worktree: { ...worktree, head: sha, ...change } }));
  for (const value of git) read.mockReturnValueOnce(value);
  const verify = () => verifyOrcaPlacement({ ...placement, orca: { ...checkout, branch: detached ? null : branch } }, session);
  if (problem) expect(verify).toThrow(problem);
  else expect(verify()).toEqual({ projectId: worktree.projectId, terminalHandle: worker.agentTerminalHandle });
});

it('requires a launch handoff and refuses a terminal handle promoted to session identity', () => {
  expect(() => verifyOrcaPlacement({ ...placement, orca: undefined }, session)).toThrow('exact checkout');
  read.mockReturnValueOnce(receipt({ dispatch }));
  read.mockReturnValueOnce(receipt({ ...workerReceipt, worker: { ...worker, agentTerminalHandle: session.sessionId } }));
  read.mockReturnValueOnce(receipt({ worktree }));
  expect(() => verifyOrcaPlacement(placement, session)).toThrow('terminal handle cannot serve');
});


it('leaves placement unobserved when no Orca CLI is available', () => {
  vi.mocked(orcaExecutable).mockReturnValue(undefined);
  expect(() => observeOrcaWorker(session, 'parent')).toThrow('pending or unobserved');
  expect(read).not.toHaveBeenCalled();
});

it('uses the native chat observation path for standalone placement', () => {
  read.mockReturnValueOnce(receipt({ kind: 'chat', orcaSessionId: 'parent', places: [{ kind: 'chat', agent: 'codex', hostId: 'local' }] }));
  expect(() => verifyOrcaPlacement({ kind: 'standalone', role: 'coordinator' },
    { backend: 'orca', sessionId: 'parent', surface: 'chat' })).not.toThrow();
});


it('binds a structured worker as chat even when Orca gives it a worker handle', () => {
  const structuredWorker = { ...worker, agentTerminalHandle: 'structworker_native',
    startOptions: { mode: { mode: 'structured' } } };
  const current = receipt({ ...workerReceipt, worker: structuredWorker, terminal: null });
  read.mockReturnValueOnce(receipt({ dispatch })).mockReturnValueOnce(current);
  expect(() => observeOrcaWorker(session, 'parent')).toThrow('surface mismatch: observed chat');
  expect(read).toHaveBeenCalledTimes(2);
  read.mockReturnValueOnce(receipt({ dispatch })).mockReturnValueOnce(current).mockReturnValueOnce(receipt({ worktree }));
  expect(observeOrcaWorker({ ...session, surface: 'chat' }, 'parent')).toMatchObject({ worktree });
});

it('reobserves the assigned Orca dispatch and checkout after reopening state with no model readback', () => {
  const { config, store } = delegatedInstallation();
  const actor = { role: placement.parentRole, sessionId: placement.parentThreadId };
  const target = { role: placement.role, sessionId: session.sessionId };
  const key = sessionBindingKey(target.role, target.sessionId, placement.task);
  registerBinding(config, actor.role, actor.sessionId, 'Controlled parent chat', undefined,
    { backend: 'orca', sessionId: actor.sessionId, surface: 'chat' });
  registerBinding(config, key, target.sessionId, 'Controlled dispatch receipt', placement, session);

  const observation = () => read.mockReturnValueOnce(receipt({ dispatch })).mockReturnValueOnce(receipt(workerReceipt))
    .mockReturnValueOnce(receipt({ worktree: { ...worktree, head: sha } }))
    .mockReturnValueOnce(checkout.checkout).mockReturnValueOnce(sha).mockReturnValueOnce(branch);
  observation();
  const repository = 'org/repo';
  const assigned = verifyOrcaAssignment(config, actor, {
    action: 'assign', issue: 7, targetId: 'assignment', targetOwner: 'imp-7', targetRole: target.role,
    targetSession: target.sessionId, targetReference: 'orca-session://session/worker', scope: ['AC-01'],
    projectId: config.id, requestId: 'request', expectedVersion: 1,
  }, 1, repository);
  expect(assigned).toEqual({ session, orcaCheckout: checkout });

  const before = store.read();
  const reopened = structuredClone(config);
  observation();
  vi.stubEnv('ORCA_TERMINAL_HANDLE', worker.agentTerminalHandle);
  try {
    verifyOrcaWorkerWrite(reopened, target, 7, {
      ...assigned, id: 'assignment', role: target.role, owner: 'imp-7', sessionId: target.sessionId,
      workCycle: 1, scope: ['AC-01'], reference: 'orca-session://session/worker', at: new Date(0).toISOString(), active: true,
    }, checkout.checkout, repository);
  } finally { vi.unstubAllEnvs(); }
  expect(coreStore(reopened).read()).toEqual(before);
  expect(read.mock.calls.map(([command, args]) => [command, ...args.slice(0, 2)])).toEqual([
    ...Array.from({ length: 2 }, () => [
      ['/orca-ide', 'orchestration', 'dispatch-show'], ['/orca-ide', 'orchestration', 'worker-show'],
      ['/orca-ide', 'worktree', 'show'], ['git', 'rev-parse', '--show-toplevel'], ['git', 'rev-parse', 'HEAD'],
      ['git', 'symbolic-ref', '--quiet'],
    ]).flat(),
  ]);
});
