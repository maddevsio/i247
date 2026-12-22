import type { BodyState } from '../../src/publication/github-body.js';
import { expect, it, vi } from 'vitest';
import { verifyOrcaAssignment, verifyOrcaWorkerWrite } from '../../src/task/orca-assignment.js';
import { registerBinding, resolveBinding, sessionBindingKey } from '../../src/config/state/bindings.js';
import { delegatedInstallation } from '../fixtures/configuration/state-installation.js';
import { verifyOrcaPlacement } from '../../src/ade/orca/placement.js';

vi.mock('../../src/ade/orca/placement.js', () => ({ verifyOrcaPlacement: vi.fn() }));

const parent = { role: 'coordinator', sessionId: 'parent' };
const target = { role: 'implementer', sessionId: 'child' };
const binding = { backend: 'orca', sessionId: target.sessionId, surface: 'terminal',
  launchRef: { id: 'ctx_1', lookupId: 'task_1' } } as const;
const repository = 'test/repo';
const checkout = { workCycle: 1, sha: 'a'.repeat(40), branch: 'refs/heads/child', checkout: '/pilot/child' };
const input = {
  action: 'assign', issue: 7, targetId: 'assignment', targetOwner: 'imp-7', targetRole: target.role,
  targetSession: target.sessionId, targetReference: 'orca-session://session/child', scope: ['AC-01'],
  projectId: 'pilot', requestId: 'request', expectedVersion: 1,
} as const;

function installation() {
  const s = delegatedInstallation();
  registerBinding(s.config, parent.role, parent.sessionId, 'Native chat receipt', { kind: 'standalone', role: parent.role },
    { backend: 'orca', sessionId: parent.sessionId, surface: 'chat' });
  return s;
}

function bind(config: ReturnType<typeof installation>['config'], observed: typeof checkout | (Omit<typeof checkout, 'branch'> & { branch: null }) = checkout) {
  return registerBinding(config, sessionBindingKey(target.role, target.sessionId, String(input.issue)), target.sessionId,
    'Dispatch and worker receipts', { kind: 'delegate', role: target.role, task: String(input.issue),
      parentRole: parent.role, parentThreadId: parent.sessionId, orca: observed }, binding);
}

it('leaves a pending dispatch unassigned and refuses a different cycle or parent', () => {
  const { config } = installation();
  const operation = { ...input, scope: [...input.scope] };
  expect(() => verifyOrcaAssignment(config, parent, operation, 1, repository)).toThrow('pending dispatch');
  bind(config);
  expect(() => verifyOrcaAssignment(config, parent, operation, 2, repository)).toThrow('cycle mismatch');
  expect(() => verifyOrcaAssignment(config, { ...parent, sessionId: 'other' }, operation, 1, repository)).toThrow('dispatch parent');
});

it('binds the checked launch and requires its terminal context for task start', () => {
  const { config } = installation();
  bind(config);
  expect(resolveBinding(config, parent.role)).toMatchObject({ session: { backend: 'orca', sessionId: 'parent' }, link: null });
  vi.mocked(verifyOrcaPlacement).mockReturnValue({ projectId: `github:${repository}`, terminalHandle: 'terminal' });
  const placed = verifyOrcaAssignment(config, parent, { ...input, scope: [...input.scope] }, 1, repository);
  expect(placed).toEqual({ session: binding, orcaCheckout: checkout });
  const assignment = { ...placed, id: input.targetId, role: target.role, owner: input.targetOwner, sessionId: target.sessionId,
    workCycle: 1, scope: [...input.scope], reference: input.targetReference, at: new Date(0).toISOString(), active: true };
  vi.stubEnv('ORCA_TERMINAL_HANDLE', 'other');
  try {
    expect(() => verifyOrcaWorkerWrite(config, target, input.issue, assignment, checkout.checkout, repository)).toThrow('terminal context mismatch');
    vi.stubEnv('ORCA_TERMINAL_HANDLE', 'terminal');
    expect(() => verifyOrcaWorkerWrite(config, target, input.issue, assignment, checkout.checkout, repository)).not.toThrow();
  } finally { vi.unstubAllEnvs(); }
});


it('checks decision assignments against the candidate and refuses the detached checkout for implementation', () => {
  const { config } = installation();
  bind(config);
  const decision = { ...input, action: 'assign-decision' as const, purpose: 'review', scope: [...input.scope] };
  for (const head of [undefined, 'b'.repeat(40), checkout.sha]) {
    expect(() => verifyOrcaAssignment(config, parent, decision, 1, repository, head)).toThrow('detached checkout');
  }
  bind(config, { ...checkout, branch: null });
  expect(() => verifyOrcaAssignment(config, parent, { ...input, scope: [...input.scope] }, 1, repository)).toThrow('feature branch');
  vi.mocked(verifyOrcaPlacement).mockReturnValueOnce({ terminalHandle: 'terminal', projectId: 'github:other/repo' });
  expect(() => verifyOrcaAssignment(config, parent, decision, 1, repository, checkout.sha)).toThrow('repository mismatch');
  vi.mocked(verifyOrcaPlacement).mockReturnValueOnce({ terminalHandle: 'terminal', projectId: `github:${repository}` });
  const placed = verifyOrcaAssignment(config, parent, decision, 1, repository, checkout.sha);
  expect(placed).toMatchObject({ orcaCheckout: { branch: null } });
  const assigned = {
    ...placed, id: input.targetId, role: target.role, owner: input.targetOwner, sessionId: target.sessionId,
    workCycle: 1, scope: [...input.scope], reference: input.targetReference, at: new Date(0).toISOString(), active: true,
  };
  vi.mocked(verifyOrcaPlacement).mockReturnValueOnce({ terminalHandle: 'terminal', projectId: `github:${repository}` });
  vi.stubEnv('ORCA_TERMINAL_HANDLE', 'terminal');
  try {
    expect(() => verifyOrcaWorkerWrite(config, target, input.issue, assigned, checkout.checkout, repository, checkout.sha)).not.toThrow();
  } finally { vi.unstubAllEnvs(); }
});

it('refuses checkout and launch changes between assignment and start', () => {
  const { config } = installation();
  const assigned = { ...bind(config).registered, id: input.targetId, role: target.role, owner: input.targetOwner,
    session: binding, sessionId: target.sessionId, workCycle: 1, scope: [...input.scope], reference: input.targetReference,
    active: true, at: new Date(0).toISOString(), orcaCheckout: checkout };
  const start = (assignment: NonNullable<BodyState['assignment']> = assigned, path = checkout.checkout, head?: string) =>
    verifyOrcaWorkerWrite(config, target, input.issue, assignment, path, repository, head);
  expect(() => start(assigned, '/other')).toThrow('checkout mismatch');
  expect(() => start({ ...assigned, orcaCheckout: { ...checkout, sha: 'b'.repeat(40) } })).toThrow('checkout binding changed');
  expect(() => start(assigned, checkout.checkout, checkout.sha)).toThrow('detached');
  expect(() => start({ ...assigned, session: { ...binding, launchRef: { ...binding.launchRef, id: 'ctx_new' } } })).toThrow('launch binding changed');
});
