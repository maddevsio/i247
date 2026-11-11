import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bodyStateSchema, currentDecision, currentResult, metadataStart, metadataEnd, readBodyState, replaceBodyState } from '../src/github-body.js';
import { requirementsText } from '../src/markdown-source.js';
import { canonicalState, canonicalText, bodyTime, taskUrl } from './github-fixture.js';
import { actors, candidateSha, previousSha } from './fixture.js';

function decided() {
  const state = canonicalState();
  state.decisionAssignments = [{ ...state.assignment!, id: 'independent', role: 'acceptor', sessionId: actors.acceptor.sessionId }];
  state.decisions = [{ id: 'accept', pr: 17, assignmentId: 'independent', purpose: 'acceptance', role: 'acceptor', sessionId: actors.acceptor.sessionId,
    sha: candidateSha, requirementsHash: state.requirements.hash, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [taskUrl()], reason: 'Independent scoped proof', at: bodyTime, revokedAt: null }];
  state.requests = [{ id: 'accept', digest: 'a'.repeat(64), publication: { pr: 17, sha: candidateSha, workCycle: 1, status: 'published', error: null } }];
  return state;
}

describe('one canonical bounded BODY protocol', () => {
  it('preserves exact human requirements and prose through metadata updates and ignores quoted/fenced marker examples', () => {
    const state = canonicalState();
    const body = replaceBodyState(canonicalText, state);
    expect(requirementsText(body)).toBe(canonicalText);
    expect(readBodyState(body, state.issue)).toEqual(state);
    state.version++;
    const next = replaceBodyState(body, state);
    expect(next.endsWith(canonicalText)).toBe(true);
    expect(readBodyState(next, state.issue)?.version).toBe(2);
    expect(readBodyState(`Quoted ${metadataStart}\n\`\`\`md\n${metadataStart}\n${metadataEnd}\n\`\`\`\n`, state.issue)).toBeNull();
    expect(() => readBodyState(body, taskUrl(12))).toThrow('different issue');
    expect(() => readBodyState(`${metadataStart}\nno JSON\n${metadataEnd}`, state.issue)).toThrow('Missing');
    expect(() => readBodyState(`${metadataStart}\n\`\`\`json\ninvalid\n\`\`\`\n${metadataEnd}`, state.issue)).toThrow();
    expect(() => readBodyState(`${metadataEnd}\n${metadataStart}`, state.issue)).toThrow('markers');
    expect(() => readBodyState(`${metadataStart}\n${'x'.repeat(65537)}\n${metadataEnd}`, state.issue)).toThrow('65536');
    const large = 'x'.repeat(65537); state.requirements = { algorithm: 'sha256', hash: createHash('sha256').update(large).digest('hex'), snapshot: large };
    expect(() => replaceBodyState(canonicalText, state)).toThrow('65536');
    expect(bodyStateSchema.parse({ ...state, unexpected: true }).unexpected).toBe(true);
  });

  it('requires current active independent assignment, role, exact SHA/cycle/scope and publication for decisions', () => {
    const accepted = (state: ReturnType<typeof decided> | null, roles: string[] | undefined = ['acceptor']) => currentDecision(state, 'acceptance', 'SCOPE', candidateSha, roles);
    expect(accepted(decided())?.verdict).toBe('passed');
    expect(accepted(null)).toBeNull(); expect(currentDecision(decided(), 'acceptance', 'SCOPE', candidateSha, undefined)).toBeNull();
    const mutations: ((s: ReturnType<typeof decided>) => void)[] = [
      s => { s.assignment = null; }, s => { s.assignment!.active = false; }, s => { s.requests = []; },
      s => { s.requests[0].id = 'foreign'; }, s => { s.requests[0].publication = null; },
      s => { s.requests[0].publication!.status = 'pending'; }, s => { s.requests[0].publication!.error = 'uncertain'; },
      s => { s.requests[0].publication!.sha = previousSha; }, s => { s.requests[0].publication!.workCycle = 2; },
      s => { s.decisions[0].requirementsHash = 'b'.repeat(64); }, s => { s.decisions[0].purpose = 'review'; },
      s => { s.decisions[0].sha = previousSha; }, s => { s.decisions[0].workCycle = 2; }, s => { s.decisions[0].scope = ['OTHER']; },
      s => { s.decisions[0].revokedAt = bodyTime; }, s => { s.decisions[0].role = 'foreign'; },
      s => { s.decisionAssignments = []; }, s => { s.decisionAssignments[0].active = false; },
      s => { s.decisionAssignments[0].role = 'reviewer'; }, s => { s.decisionAssignments[0].sessionId = 'other'; },
      s => { s.decisionAssignments[0].workCycle = 2; }, s => { s.decisionAssignments[0].scope = ['OTHER']; },
      s => { s.assignment!.sessionId = actors.acceptor.sessionId; },
    ];
    for (const change of mutations) { const state = decided(); change(state); expect(accepted(state)).toBeNull(); }
  });

  it('keeps worker results separate from acceptance and rejects stale/missing ownership and publication', () => {
    const fresh = () => { const state = decided(); state.requests[0].id = 'result'; state.progress = { requirementsHash: state.requirements.hash, sha: candidateSha, workCycle: 1,
      role: 'implementer', sessionId: actors.implementer.sessionId, assignmentId: 'owned-work', operationId: 'result',
      reason: 'Own result', next: 'Independent review', trigger: 'Review event', at: bodyTime, evidence: [taskUrl()], slices: [],
      outcomes: [{ id: 'SCOPE', verdict: 'passed', summary: 'Actual evidence linked', evidence: [taskUrl()] }] }; return state; };
    expect(currentResult(fresh(), 'SCOPE', candidateSha)?.verdict).toBe('passed');
    expect(currentResult(null, 'SCOPE', candidateSha)).toBeNull();
    const mutations: ((s: ReturnType<typeof fresh>) => void)[] = [
      s => { s.assignment = null; }, s => { s.assignment!.active = false; }, s => { s.progress = null; },
      s => { s.progress!.requirementsHash = 'b'.repeat(64); }, s => { s.progress!.sha = previousSha; }, s => { s.progress!.workCycle = 2; }, s => { s.progress!.assignmentId = 'foreign'; },
      s => { s.progress!.role = 'acceptor'; }, s => { s.progress!.sessionId = 'foreign'; }, s => { s.assignment!.scope = []; },
      s => { s.requests = []; }, s => { s.requests[0].publication = null; }, s => { s.requests[0].publication!.status = 'pending'; },
      s => { s.requests[0].publication!.error = 'failed'; }, s => { s.requests[0].publication!.sha = previousSha; },
      s => { s.requests[0].publication!.workCycle = 2; }, s => { s.progress!.outcomes = undefined; }, s => { s.progress!.outcomes![0].id = 'OTHER'; },
    ];
    for (const change of mutations) { const state = fresh(); change(state); expect(currentResult(state, 'SCOPE', candidateSha)).toBeNull(); }
    const invalid = fresh(); invalid.progress!.outcomes![0].evidence = [];
    expect(() => bodyStateSchema.parse(invalid)).toThrow('requires evidence');
    const duplicate = fresh();
    duplicate.progress!.slices = [{ issue: 12, phase: 'blocked', reason: 'Waiting', next: 'Retry', trigger: 'Event' },
      { issue: 12, phase: 'implementing', reason: 'Working', next: 'Report', trigger: 'Event' }];
    expect(() => bodyStateSchema.parse(duplicate)).toThrow('Duplicate progress slice');
  });
});

it('limits temporary creation bindings to unfinished receipts in the same repository', () => {
  const state = canonicalState();
  state.issue = taskUrl(0);
  const command = { verb: 'task-new', issue: 0, pr: null, head: null, alias: 'coordinator', role: 'coordinator', sessionId: 'creator', startedAt: bodyTime, finishedAt: null as string | null, exit: null, recovery: 'Inspect the original task-new request' };
  const receipt = { id: 'creation', digest: 'a'.repeat(64), publication: null, command };
  state.requests = [receipt];
  expect(readBodyState(replaceBodyState(canonicalText, state), taskUrl(90))).toEqual(state);
  expect(() => readBodyState(replaceBodyState(canonicalText, state), 'https://github.com/another/repository/issues/90')).toThrow('different issue');
  for (const mutate of [() => { state.requests = [{ id: 'legacy', digest: 'a'.repeat(64), publication: null }]; }, () => { command.verb = 'task-edit'; }, () => { command.issue = 90; }, () => { command.finishedAt = bodyTime; }]) {
    state.requests = [structuredClone(receipt)];
    state.requests[0].command = command;
    command.verb = 'task-new'; command.issue = 0; command.finishedAt = null;
    mutate();
    expect(() => readBodyState(replaceBodyState(canonicalText, state), taskUrl(90))).toThrow('different issue');
  }
});

it('round trips unknown metadata fields at every stored depth and refuses future-version rewrites', () => {
  const state = decided();
  state.requests[0].command = { verb: 'task-result', issue: 8, alias: 'implementer-8', role: 'implementer', startedAt: bodyTime, finishedAt: bodyTime, exit: 0 };
  state.progress = { sha: candidateSha, reason: 'Progress', next: 'Review', trigger: 'Review event', evidence: [], slices: [{ issue: 20, phase: 'implementing', reason: 'Work', next: 'Check', trigger: 'Done' }], at: bodyTime,
    outcomes: [{ id: 'SCOPE', verdict: 'unknown', summary: 'Pending', evidence: [] }] };
  state.execution = { input: null, output: null, resources: null, checkpointDue: null, wait: null, next: null, assignmentId: state.assignment!.id, workCycle: 1, startedAt: null, progressedAt: null, progress: null };
  state.assignmentHistory = [{ assignment: state.assignment!, binding: state.binding, progress: state.progress, execution: state.execution, disposition: 'completed', reason: 'History', reference: taskUrl(), at: bodyTime }];
  state.executionHistory = [state.execution];
  state.requirementsHistory = [{ requirements: state.requirements, reference: taskUrl(), at: bodyTime }];
  state.delivery = { pr: 17, sha: candidateSha, at: bodyTime };
  const addUnknown = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(addUnknown);
    else if (value && typeof value === 'object') {
      Object.values(value).forEach(addUnknown);
      Object.assign(value, { futureField: { retained: true } });
    }
  };
  addUnknown(state);
  const body = replaceBodyState(canonicalText, state);
  const parsed = readBodyState(body, state.issue)!;
  expect(parsed).toEqual(state);
  expect(readBodyState(replaceBodyState(body, parsed), state.issue)).toEqual(state);
  const future = body.replace('"schemaVersion": 1', '"schemaVersion": 2');
  expect(readBodyState(future, state.issue)?.schemaVersion).toBe(2);
  const message = 'metadata written by a newer factory; update the runtime';
  expect(() => replaceBodyState(future, state)).toThrow(message);
  state.schemaVersion = 2;
  expect(() => replaceBodyState(body, state)).toThrow(message);
});
