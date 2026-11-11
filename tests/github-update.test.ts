import { execFileSync } from 'node:child_process';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGithubTools, callTool } from '../src/tools.js';
import { updateGithubTask, recordGithubDecision } from '../src/github-update.js';
import { prStatus, prCheck, readinessMarkdown, publishReadiness } from '../src/pr-status.js';
import { observePr, readinessForIssue, selectReadiness } from '../src/pr-observation.js';
import { projectTaskStatus, taskStatusMarkdown } from '../src/task-status.js';
import { replaceBodyState, metadataStart, metadataEnd } from '../src/github-body.js';
import { githubFixture, canonicalState, canonicalText, bodyTime, taskUrl } from './github-fixture.js';
import { actors, candidateSha, previousSha } from './fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
const settings = () => f.config.projects.sample.githubReadiness!;
const tool = (actor = actors.implementer) => createGithubTools(f.config, actor);
const update = (input: unknown, actor = actors.implementer) => callTool(tool(actor), 'github.update', input) as { ready?: boolean; status: string; changed: boolean; version: number };
const decide = (input: unknown, actor = actors.acceptor) => callTool(tool(actor), 'github.decision', input) as { ready: boolean; changed: boolean };
const base = (id: string, action: string) => ({ projectId: 'sample', issue: 8, requestId: id, expectedVersion: f.state().version, action });
const result = (id = 'own-result') => ({ ...base(id, 'progress'), pr: 17, workCycle: 1, progress: { sha: candidateSha, reason: 'Own verified result', next: 'Independent scoped review', trigger: 'Reviewer event',
  evidence: [taskUrl()], slices: [], outcomes: [{ id: 'SCOPE', verdict: 'passed', summary: 'Verified warm/miss paths', evidence: [taskUrl()] }] } });
function assign(id = 'accept-assignment', purpose = 'acceptance', requestId = 'assign-'+id) {
  return update({ ...base(requestId, 'assign-decision'), purpose, targetId: id, targetOwner: purpose+'-owner', targetRole: purpose === 'review' ? 'reviewer' : 'acceptor',
    targetSession: purpose === 'review' ? actors.reviewer.sessionId : actors.acceptor.sessionId, targetReference: 't3-thread://v2/environment/independent', scope: ['SCOPE'] }, actors.coordinator);
}
const decision = (id = 'decision') => ({ ...base(id, 'record'), assignmentId: 'accept-assignment', purpose: 'acceptance', pr: 17, sha: candidateSha, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [taskUrl()], reason: 'Own independent acceptance' });
beforeEach(() => { vi.mocked(execFileSync).mockReset(); f = githubFixture(); });

describe('result → canonical BODY → mandatory pr-check/publication/readback', () => {
  it('publishes exact scoped worker evidence, returns ready only after current table, and retries without changing cycle/result', () => {
    const input = result();
    expect(update(input)).toMatchObject({ status: 'published', ready: false, changed: true });
    const retained = f.state(); const body = f.pull.body;
    expect(retained.progress).toMatchObject({ sha: candidateSha, role: 'implementer', sessionId: actors.implementer.sessionId, workCycle: 1 });
    expect(f.pull.body).toContain('✅ passed — worker result: Verified warm/miss paths');
    expect(f.pull.body).toContain('Worker declaration (historical)');
    expect(f.pull.body).toContain('scoped checks complete');
    expect(f.pull.body.startsWith('Human context before readiness.\n')).toBe(true);
    expect(update({ projectId: 'sample', issue: 8, requestId: input.requestId, action: 'retry' })).toMatchObject({ status: 'published', ready: true, changed: false });
    expect(f.state()).toEqual(retained); expect(f.pull.body).toBe(body);
    expect(f.calls.some(c => c.endpoint.includes('/comments') && c.patch)).toBe(false);
    const observed = projectTaskStatus(settings(), 8);
    expect(observed.source).toBe('managed-body');
    expect(observed.owner).toBe('worker');
    expect(f.calls.some(c => c.endpoint.includes('/issues/8/comments'))).toBe(false);
  });

  it('retains recorded result on forced publisher failure and converges from stored retry after a fresh role-bound process', () => {
    let fail = true;
    f.hook((endpoint, patch) => { if (fail && patch && endpoint.endsWith('/pulls/17')) throw new Error('Injected API outage'); });
    const input = result();
    expect(() => update(input)).toThrow(/Publication pending.*own-result/);
    expect(f.state().progress?.sha).toBe(candidateSha);
    expect(f.state().requests.at(-1)?.publication).toMatchObject({ status: 'pending', error: expect.any(String) });
    const pending = prStatus(settings(), observePr(settings(), 17));
    expect(pending.publication).toContain('own-result');
    expect(pending.next).toContain('Retry operation own-result');
    expect(pending.wait).toContain('Publication pending');
    expect(projectTaskStatus(settings(), 8)).toMatchObject({ phase: '⏳ pending — result recorded; publication incomplete', next: expect.stringContaining('own-result') });
    fail = false;
    const restartedTools = createGithubTools(f.config, actors.implementer);
    expect(callTool(restartedTools, 'github.update', { projectId: 'sample', issue: 8, requestId: 'own-result', action: 'retry' })).toMatchObject({ ready: false });
    expect(callTool(restartedTools, 'github.update', { projectId: 'sample', issue: 8, requestId: 'own-result', action: 'retry' })).toMatchObject({ ready: true });
    expect(f.state().assignment?.workCycle).toBe(1);
    expect(f.state().decisions).toEqual([]);
    expect(f.state().requests.filter(r => r.id === 'own-result')).toHaveLength(1);
  });

  it('shows an interrupted null-error publication and blocks the same gate until retry completes', () => {
    update(result());
    const interrupted = f.state();
    interrupted.requests.at(-1)!.publication!.status = 'pending';
    interrupted.requests.at(-1)!.publication!.error = null;
    f.setState(interrupted);
    const projection = prStatus(settings(), observePr(settings(), 17));
    expect(projection).toMatchObject({ publication: expect.stringContaining('own-result'), wait: expect.stringContaining('Publication pending'), next: expect.stringContaining('own-result') });
    expect(readinessMarkdown(projection)).toContain('Retry operation own-result');
    const check = prCheck(settings(), 17);
    expect(check).toMatchObject({ ready: false, published: true, criteriaReady: false });
    expect(check.blockers).toContainEqual(projection.blockers[0]);
    expect(update({ projectId: 'sample', issue: 8, requestId: 'own-result', action: 'retry' }).status).toBe('published');
    expect(prStatus(settings(), observePr(settings(), 17)).publication).toBe('No pending publication observed');
    expect(prCheck(settings(), 17)).toMatchObject({ ready: true, published: true });
  });

  it('reports a changed publication when native facts change during confirmation', () => {
    settings().outcomes[0].source = 'ci';
    const input = result(); input.progress.outcomes = [];
    update(input);
    const state = f.state(); state.requests.at(-1)!.publication!.status = 'pending'; f.setState(state);
    f.afterWrite(endpoint => { if (endpoint.endsWith('/issues/8')) f.checks[0].conclusion = 'failure'; });
    expect(update({ projectId: 'sample', issue: 8, requestId: input.requestId, action: 'retry' })).toMatchObject({ changed: true, ready: false });
    expect(f.pull.body).toContain('❌ failed');
  });

  it('reports uncertain target readback, tolerates unavailable error persistence, and never claims rollback', () => {
    f.afterWrite(endpoint => { if (endpoint.endsWith('/pulls/17')) f.pull.body = 'Concurrent prose after write'; });
    expect(() => update(result())).toThrow('Publication pending');
    expect(f.state().progress).not.toBeNull();
    f.afterWrite();
    expect(update({ projectId: 'sample', issue: 8, requestId: 'own-result', action: 'retry' }).ready).toBe(false);
    expect(update({ projectId: 'sample', issue: 8, requestId: 'own-result', action: 'retry' }).ready).toBe(true);
    let broken = false;
    f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) { broken = true; throw new Error('Outage'); } if (broken) throw new Error('Still unavailable'); });
    const next = result('second-result');
    expect(() => update(next)).toThrow('Publication pending');
    f.hook();
    expect(f.state().requests.at(-1)?.publication?.status).toBe('pending');
  });

  it('rejects stale source SHA/cycle/requirements and identity spoofing before current readiness', () => {
    expect(() => update({ ...result(), workCycle: 2 })).toThrow('Stale work cycle');
    expect(() => update({ ...result(), progress: { ...result().progress, sha: previousSha } })).toThrow('Result SHA');
    expect(() => update({ ...result(), progress: { ...result().progress, outcomes: [{ id: 'FOREIGN', verdict: 'passed', summary: 'bad', evidence: [taskUrl()] }] } })).toThrow('outside owned');
    expect(() => update({ ...result(), role: 'coordinator' })).toThrow();
    expect(() => update(result(), { role: 'implementer', sessionId: 'foreign' })).toThrow('ownership');
    expect(() => update(result(), actors.coordinator)).toThrow('cannot author');
    expect(() => recordGithubDecision(f.config, actors.implementer, decision())).toThrow('Forbidden');
    f.issues.get(8)!.body += '\nChanged MAIN requirements.\n';
    expect(() => update(result())).toThrow('requirements changed');
    const stale = prStatus(settings(), observePr(settings(), 17));
    expect(stale.rows[0].verdict).toBe('unknown');
    expect(stale.wait).toContain(stale.rows[0].status);
    expect(stale.next).toBe(stale.rows[0].next);
    expect(update(base('reconcile-current', 'reconcile')).status).toBe('recorded');
    expect(f.state().requirementsHistory).toHaveLength(1);
    expect(() => update({ ...result(), expectedVersion: 0 })).toThrow('Stale BODY');
  });

  it('preserves result and stable operation when source preflight/readback is uncertain', () => {
    let reads = 0;
    f.hook((endpoint, patch) => { if (endpoint.endsWith('/issues/8') && !patch && ++reads === 2) f.issues.get(8)!.body += 'Concurrent edit'; });
    expect(() => update(result())).toThrow('Canonical write failed or uncertain');
    f.hook(); f.setState(canonicalState()); reads = 0;
    f.hook((endpoint, patch) => { if (endpoint.endsWith('/issues/8') && !patch && ++reads === 3) f.issues.get(8)!.body += 'Human concurrent change'; });
    expect(() => update(result())).toThrow('Canonical write failed or uncertain');
    f.hook(); f.setState(canonicalState());
    let once = true;
    f.afterWrite(endpoint => { if (once && endpoint.endsWith('/issues/8')) { once = false; f.issues.get(8)!.body += 'Concurrent human note'; } });
    expect(() => update(result())).toThrow(/requestId=own-result/);
    expect(f.state().requests.some(r => r.id === 'own-result')).toBe(true);
  });

  it('rejects reused requests with different payloads and unknown/recursive/foreign-tool retry receipts', () => {
    const input = result(); update(input);
    expect(() => update({ ...input, progress: { ...input.progress, reason: 'different' } })).toThrow('different actor or payload');
    expect(() => update({ projectId: 'sample', issue: 8, requestId: 'absent', action: 'retry' })).toThrow('Unknown/legacy');
    expect(() => decide({ projectId: 'sample', issue: 8, requestId: input.requestId, action: 'retry' })).toThrow('Unknown/legacy');
    const state = f.state(); state.requests[0].operation = '{"action":"retry"}'; f.setState(state);
    expect(() => update({ projectId: 'sample', issue: 8, requestId: input.requestId, action: 'retry' })).toThrow('recursive');
    const old = f.state(); old.requests[0].operation = undefined; old.requests[0].tool = undefined; f.setState(old);
    expect(update(input).status).toBe('published');
    expect(f.state().requests[0].operation).toBeDefined();
    expect(() => updateGithubTask(f.config, actors.implementer, { ...input, projectId: 'missing' })).toThrow('no GitHub BODY');
    expect(() => update({ projectId: 'missing', issue: 8, requestId: 'absent', action: 'retry' })).toThrow('no GitHub BODY');
  });
});

describe('independent decisions and permitted coordinator transitions', () => {
  it('records own scoped decision, shares it with task/PR views, revokes without duplication and rejects actor/owner/scope errors', () => {
    settings().outcomes[0].source = 'decision';
    assign();
    expect(() => assign('accept-assignment', 'acceptance', 'duplicate-assignment')).toThrow('already assigned');
    expect(decide(decision())).toMatchObject({ ready: false });
    expect(decide({ projectId: 'sample', issue: 8, requestId: 'decision', action: 'retry' })).toMatchObject({ changed: false });
    const status = prStatus(settings(), observePr(settings(), 17));
    expect(status.rows[0]).toMatchObject({ verdict: 'passed', owner: expect.stringContaining('acceptor') });
    const state = f.state(); state.progress = { sha: candidateSha, reason: 'Worker handoff', next: 'Observe', trigger: 'Event', evidence: [], slices: [], at: bodyTime }; f.setState(state);
    expect(projectTaskStatus(settings(), 8).decisions[0].decision?.verdict).toBe('passed');
    expect(taskStatusMarkdown(projectTaskStatus(settings(), 8))).toContain('SCOPE/acceptance: ✅ passed');
    expect(decide({ ...base('revoke-own', 'revoke'), decisionId: 'decision' }).ready).toBe(false);
    expect(f.state().decisions).toHaveLength(1);
    expect(f.state().decisions[0].revokedAt).not.toBeNull();
    expect(() => decide({ ...base('revoke-foreign', 'revoke'), decisionId: 'absent' })).toThrow('Own decision');
    expect(() => decide(decision('bad-owner'), { role: 'acceptor', sessionId: 'foreign' })).toThrow('assignment/cycle/scope');
    expect(() => decide({ ...decision('wrong-scope'), scope: ['OTHER'] })).toThrow('assignment/cycle/scope');
    expect(() => decide({ ...decision('wrong-cycle'), workCycle: 2 })).toThrow('assignment/cycle/scope');
    expect(() => decide({ ...decision('wrong-head'), sha: previousSha })).toThrow('actual PR head');
    expect(() => decide({ ...decision('wrong-cap'), purpose: 'review' })).toThrow('Forbidden');
    expect(() => decide({ ...decision('role-spoof'), sessionId: 'forged' })).toThrow();
  });

  it('marks an old decision unknown when upgrading its receipt after requirements change', () => {
    settings().outcomes[0].source = 'decision';
    assign();
    const input = decision(); decide(input);
    const state = f.state();
    const receipt = state.requests.find(r => r.id === input.requestId)!;
    receipt.operation = undefined; receipt.tool = undefined;
    f.setState(state);
    f.issues.get(8)!.body += '\nNew requirement.\n';
    expect(() => decide(input)).toThrow('Publication pending');
    expect(f.issues.get(8)!.body).toContain('Requirements changed; explicit reconciliation required');
    expect(f.issues.get(8)!.body).toContain('unknown — stale, revoked or publication pending');
  });

  it('invalidates same-SHA acceptance on rework, retains old decisions, and allows fresh independent cycle evidence', () => {
    settings().outcomes[0].source = 'decision'; assign(); decide(decision());
    expect(() => update({ ...base('bad-rework', 'rework'), pr: 17, workCycle: 2 }, actors.coordinator)).toThrow('Stale work cycle');
    expect(update({ ...base('rework', 'rework'), pr: 17, workCycle: 1 }, actors.coordinator)).toMatchObject({ ready: false });
    expect(f.state().assignment?.workCycle).toBe(2); expect(f.state().decisions).toHaveLength(1);
    expect(prStatus(settings(), observePr(settings(), 17)).rows[0].verdict).toBe('unknown');
    assign('cycle2');
    expect(decide({ ...decision('cycle2-decision'), assignmentId: 'cycle2', workCycle: 2 }).ready).toBe(false);
    expect(f.state().decisions).toHaveLength(2);
  });

  it('denies coordinator evidence and self/unknown role assignment, and scopes new ownership without duplicate claims', () => {
    const assignment = { ...base('assign', 'assign-decision'), purpose: 'review', targetId: 'review', targetOwner: 'reviewer', targetRole: 'reviewer', targetSession: actors.implementer.sessionId, targetReference: 't3-thread://v2/env/thread', scope: ['SCOPE'] };
    expect(() => update(assignment, actors.coordinator)).toThrow('non-independent');
    expect(() => update({ ...assignment, targetRole: 'unknown', targetSession: 'other' }, actors.coordinator)).toThrow('Unknown');
    expect(() => update(assignment)).toThrow('Only configured coordinator');
    const state = f.state(); state.assignment!.active = false; f.setState(state);
    expect(() => update(assignment, actors.coordinator)).toThrow('Active primary');
    const newAssignment = { projectId: 'sample', issue: 18, expectedVersion: 0, requestId: 'cache-assignment', action: 'assign', targetId: 'ci18-owner', targetOwner: 'ci07', targetRole: 'implementer', targetSession: 'actual-ci-thread', targetReference: 't3-thread://v2/env/ci', scope: ['CACHE-01'] };
    expect(() => update({ ...newAssignment, scope: ['FOREIGN'] }, actors.coordinator)).toThrow('outside configured');
    expect(update(newAssignment, actors.coordinator).status).toBe('recorded');
    expect(f.state(18).assignment).toMatchObject({ owner: 'ci07', workCycle: 1 });
    expect(() => update({ ...newAssignment, expectedVersion: f.state(18).version, requestId: 'duplicate' }, actors.coordinator)).toThrow('no duplicate');
    expect(() => update({ ...base('own-assign', 'assign'), ...newAssignment, issue: 8, expectedVersion: f.state().version, requestId: 'own-assign' })).toThrow('Only coordinator');
  });

  it('rejects overlapping decision scopes even when assignment identifiers differ', () => {
    assign();
    expect(() => assign('another-assignment')).toThrow('Decision scope already assigned');
  });

  it('assigns changed requirements on an unassigned child atomically without reviving its parent owner', () => {
    const state = canonicalState(12); state.assignment = null; state.binding = null; f.setState(state);
    const parent = f.state(); parent.assignment!.active = false; f.setState(parent);
    const issue = f.issues.get(12)!;
    issue.body = replaceBodyState('## Outcome and problem\n\nCurrent child requirements after manual refinement.\n', state);
    const untouched = issue.body;
    const input = { projectId: 'sample', issue: 12, expectedVersion: state.version, requestId: 'fresh-child-owner', action: 'assign',
      targetId: 'child-implementation', targetOwner: 'fresh-worker', targetRole: 'implementer', targetSession: actors.implementer.sessionId,
      targetReference: 't3-thread://v2/environment/fresh-worker', scope: ['P12-RESULT'] };
    expect(() => update(input)).toThrow('Only coordinator');
    expect(() => update({ ...input, scope: ['FOREIGN'] }, actors.coordinator)).toThrow('outside configured');
    expect(() => update({ ...input, expectedVersion: 0 }, actors.coordinator)).toThrow('Stale BODY version');
    expect(issue.body).toBe(untouched);
    expect(update(input, actors.coordinator)).toMatchObject({ status: 'recorded', version: 2 });
    const assigned = f.state(12);
    expect(assigned.requirements.snapshot).toContain('Current child requirements after manual refinement.');
    expect(assigned.requirementsHistory).toEqual([{ requirements: state.requirements, reference: taskUrl(12), at: state.updatedAt }]);
    expect(assigned.assignment).toMatchObject({ id: input.targetId, sessionId: actors.implementer.sessionId, workCycle: 1, scope: input.scope });
    expect(assigned.binding?.link).toBe(input.targetReference);
    expect(assigned.progress).toBeNull(); expect(assigned.decisions).toEqual([]);
    expect(update(input, actors.coordinator)).toMatchObject({ changed: false, version: 2 });
    expect(f.state(12)).toEqual(assigned);
    expect(() => update({ ...input, requestId: 'duplicate-child-owner', expectedVersion: assigned.version }, actors.coordinator)).toThrow('no duplicate ownership');
    const progress = { ...result('fresh-child-result'), issue: 12, expectedVersion: assigned.version,
      progress: { ...result().progress, outcomes: [{ id: 'P12-RESULT', verdict: 'passed', summary: 'Own current result', evidence: [taskUrl(12)] }] } };
    expect(update(progress)).toMatchObject({ status: 'published' });
    expect(f.state(12).progress).toMatchObject({ assignmentId: input.targetId, requirementsHash: assigned.requirements.hash, sessionId: actors.implementer.sessionId });
    expect(f.state().assignment?.active).toBe(false);
  });

  it('does not assign a child when requirements change between observation and write', () => {
    const state = canonicalState(12); state.assignment = null; state.binding = null; f.setState(state);
    const issue = f.issues.get(12)!;
    issue.body += '\nCurrent human requirements before assignment.\n';
    let reads = 0;
    f.hook((endpoint, patch) => {
      if (!patch && endpoint.endsWith('/issues/12') && ++reads === 2) issue.body += '\nConcurrent human requirement.\n';
    });
    expect(() => update({ projectId: 'sample', issue: 12, expectedVersion: state.version, requestId: 'racing-child-owner', action: 'assign',
      targetId: 'child-owner', targetOwner: 'worker', targetRole: 'implementer', targetSession: actors.implementer.sessionId,
      targetReference: 't3-thread://v2/environment/worker', scope: ['P12-RESULT'] }, actors.coordinator)).toThrow('Canonical write failed or uncertain');
    expect(f.calls.some(call => call.patch)).toBe(false);
    expect(f.state(12)).toEqual(state);
    expect(issue.body).toContain('Concurrent human requirement.');
  });

  it('starts a later cycle for replacement ownership without reviving old results or independent decisions', () => {
    update(result());
    settings().outcomes[0].source = 'decision'; assign(); decide(decision());
    expect(prStatus(settings(), observePr(settings(), 17)).rows[0].verdict).toBe('passed');
    const retired = f.state(); retired.assignment!.active = false; f.setState(retired);
    update({ ...base('replacement-owner', 'assign'), targetId: 'replacement', targetOwner: 'replacement-worker', targetRole: 'implementer',
      targetSession: 'replacement-session', targetReference: 't3-thread://v2/environment/replacement', scope: ['SCOPE'] }, actors.coordinator);
    const replaced = f.state();
    expect(replaced.assignment).toMatchObject({ id: 'replacement', workCycle: retired.assignment!.workCycle + 1 });
    expect(replaced.progress).toBeNull();
    expect(replaced.decisionAssignments.every(assignment => !assignment.active)).toBe(true);
    expect(replaced.decisions).toEqual(retired.decisions);
    expect(replaced.requirementsHistory).toEqual(retired.requirementsHistory);
    expect(prStatus(settings(), observePr(settings(), 17)).rows[0].verdict).toBe('unknown');
    expect(() => decide(decision('retired-decision'))).toThrow('assignment/cycle/scope');
  });

  it('fails closed on malformed/current requirements and context configuration rather than guessing role or source', () => {
    expect(() => selectReadiness(settings(), 'constructor')).toThrow('Unknown');
    expect(selectReadiness(settings(), '').scopeLabel).toBe(settings().scopeLabel);
    const cache = selectReadiness(settings(), 'ci-cache'); expect(cache.pilot?.rootIssue).toBe(18);
    expect(readinessForIssue(settings(), 18).outcomes[0].id).toBe('CACHE-01');
    settings().contracts!.duplicate = settings().contracts!['ci-cache'];
    expect(() => readinessForIssue(settings(), 18)).toThrow('Ambiguous');
    delete settings().contracts!.duplicate;
    const issue = f.issues.get(8)!;
    const previous = issue.body;
    issue.body += '\nnew requirements';
    expect(() => decide(decision())).toThrow('requirements changed');
    issue.body = previous;
    expect(() => recordGithubDecision(f.config, actors.coordinator, decision())).toThrow('Forbidden');
    expect(() => update({ projectId: 'sample', issue: 18, expectedVersion: 0, requestId: 'no-migrate', action: 'rework', pr: 17, workCycle: 1 }, actors.coordinator)).toThrow();
    const source = settings().contracts; settings().contracts = undefined; expect(readinessForIssue(settings(), 18).pilot?.rootIssue).toBe(18); settings().contracts = source;
  });
});


describe('mandatory current table delivery gate and explicit prose guard', () => {
  it('publishes the issue 12 result and independent review from its own configured facts', () => {
    const state = canonicalState(12);
    state.assignment!.scope = ['P12-RESULT'];
    f.setState(state);
    const input = { ...result('issue12-result'), issue: 12, progress: { ...result().progress,
      outcomes: [{ id: 'P12-RESULT', verdict: 'passed', summary: 'Issue 12 evidence', evidence: [taskUrl(12)] }] } };
    expect(update(input)).toMatchObject({ ready: false, status: 'published' });
    expect(f.pull.body).toContain('Issue 12 evidence');
    expect(f.pull.body).toContain('P12-RESULT');
    expect(f.pull.body).not.toContain('P8-OUTPUT');
    expect(f.state().progress).toBeNull();
    expect(f.state(12).progress?.sha).toBe(candidateSha);
    expect(update({ projectId: 'sample', issue: 12, requestId: input.requestId, action: 'retry' }).status).toBe('published');
    const assigned = { projectId: 'sample', issue: 12, expectedVersion: f.state(12).version, requestId: 'issue12-review-assignment', action: 'assign-decision', purpose: 'review', targetId: 'review-12', targetOwner: 'reviewer', targetRole: 'reviewer', targetSession: actors.reviewer.sessionId, targetReference: 't3-thread://v2/environment/independent', scope: ['P12-REVIEW'] };
    update(assigned, actors.coordinator);
    const review = { projectId: 'sample', issue: 12, expectedVersion: f.state(12).version, requestId: 'issue12-review', action: 'record', assignmentId: 'review-12', purpose: 'review', pr: 17, sha: candidateSha, workCycle: 1, scope: ['P12-REVIEW'], verdict: 'passed', evidence: [taskUrl(12)], reason: 'Independent review' };
    expect(() => decide(review, actors.implementer)).toThrow();
    expect(decide(review, actors.reviewer)).toMatchObject({ ready: false });
    expect(f.state(12).decisions).toHaveLength(1);
    expect(f.pull.body).toContain('Independent review');
    expect(f.pull.body).toContain('Human context before readiness.');
  });
  it('rejects missing/stale/foreign-head status, publishes truthfully, then permits idempotent scoped retry', () => {
    settings().outcomes[0].source = 'ci';
    const first = prCheck(settings(), 17);
    expect(first).toMatchObject({ ready: false, criteriaReady: true, published: true, changed: true });
    expect(first.blockers[0].criterion).toContain('missing/stale');
    expect(prCheck(settings(), 17)).toMatchObject({ ready: true, published: true, changed: false });
    const complete = prStatus(settings(), observePr(settings(), 17));
    expect(complete.readiness).toContain('scoped checks complete');
    expect(complete.next).toContain('product decision');
    expect(readinessMarkdown(complete)).toContain('✅ passed');
    expect(complete.rows[0].next).toBe('No action for this scoped criterion');
    f.pull.body = f.pull.body.replace('native CI', 'outdated CI');
    expect(prCheck(settings(), 17).ready).toBe(false);
    const writes = f.calls.filter(c => c.patch).length;
    expect(prCheck(settings(), 17, previousSha)).toMatchObject({ ready: false, published: false });
    expect(f.calls.filter(c => c.patch)).toHaveLength(writes);
    f.pull.body = '<!-- project-24-7:readiness:start -->';
    expect(prCheck(settings(), 17)).toMatchObject({ ready: false, published: false });
  });

  it('distinguishes successfully published blockers from readiness and observes later native facts', () => {
    expect(prCheck(settings(), 17)).toMatchObject({ ready: false, criteriaReady: false, published: true });
    settings().outcomes[0].source = 'ci';
    let reads = 0;
    f.hook((endpoint, patch) => { if (endpoint.endsWith('/pulls/17') && !patch && ++reads === 5) f.checks[0].status = 'in_progress'; });
    const changed = prCheck(settings(), 17);
    expect(changed.ready).toBe(false);
    expect(changed.blockers.some(b => b.criterion.includes('Facts changed'))).toBe(true);
    f.hook(); f.checks[0].status = 'completed';
    prCheck(settings(), 17);
    expect(prCheck(settings(), 17).ready).toBe(true);
    reads = 0;
    f.hook((endpoint, patch) => { if (endpoint.endsWith('/pulls/17') && !patch && ++reads === 4) f.pull.body = 'Human removed table'; });
    expect(prCheck(settings(), 17).ready).toBe(false);
  });

  it('rejects a table refreshed after the initial observation even when the replacement is current', () => {
    settings().outcomes[0].source = 'ci';
    prCheck(settings(), 17);
    let reads = 0;
    f.hook((endpoint, patch) => {
      if (endpoint.endsWith('/pulls/17') && !patch && ++reads === 2) f.pull.body = f.pull.body.replace('native CI', 'stale CI');
    });
    const refreshed = prCheck(settings(), 17);
    expect(refreshed).toMatchObject({ ready: false, published: true, changed: true });
    expect(refreshed.blockers.some(b => b.criterion.includes('missing/stale'))).toBe(true);
    f.hook();
    expect(prCheck(settings(), 17)).toMatchObject({ ready: true, changed: false });
  });

  it('allows an explicit expected-hash prose cleanup, preserves it on retry and rejects stale or marker-bearing inputs', () => {
    const original = prStatus(settings(), observePr(settings(), 17));
    const prose = { text: 'Current scope.\nStop: independent acceptance pending.\nEvidence: '+taskUrl()+'\n', expectedBodyHash: original.bodyHash };
    expect(publishReadiness(settings(), 17, candidateSha, prose).changed).toBe(true);
    expect(f.pull.body.startsWith(prose.text)).toBe(true);
    expect(publishReadiness(settings(), 17, candidateSha, prose).changed).toBe(false);
    expect(() => publishReadiness(settings(), 17, candidateSha, { ...prose, text: 'Different desired text' })).toThrow('body hash changed');
    expect(() => publishReadiness(settings(), 17, candidateSha, { ...prose, text: '<!-- project-24-7:readiness:start -->' })).toThrow('Invalid guarded');
    expect(() => publishReadiness(settings(), 17, candidateSha, { ...prose, text: 'x'.repeat(32769) })).toThrow('Invalid guarded');
    f.pull.body = 'Human prose without table';
    expect(() => publishReadiness(settings(), 17, candidateSha, prose)).toThrow('body hash changed');
    expect(() => publishReadiness(settings(), 17, previousSha)).toThrow('candidate SHA is stale');
    f.pull.body = '<!-- project-24-7:readiness:end -->';
    const hash = prStatus(settings(), observePr(settings(), 17)).bodyHash;
    expect(publishReadiness(settings(), 17, candidateSha, { text: 'Explicit authorized repair', expectedBodyHash: hash }).changed).toBe(true);
  });

  it('shows deferred parent criteria and current native merge disposition without inventing parent acceptance', () => {
    settings().outcomes.push({ id: 'PARENT', meaning: 'Separate parent outcome', source: 'decision', next: 'Later independent owner', requiredForDelivery: false });
    f.pull.merged = true; f.pull.state = 'closed'; f.pull.merge_commit_sha = previousSha;
    const status = prStatus(settings(), observePr(settings(), 17));
    expect(status.disposition).toContain(previousSha);
    expect(status.readiness).toContain('incomplete');
    expect(status.rows[0].verdict).toBe('unknown');
    expect(readinessMarkdown(status)).toContain('deferred parent outcome');
    f.pull.merge_commit_sha = null;
    expect(prStatus(settings(), observePr(settings(), 17)).disposition).toContain('unknown merge SHA');
    f.pull.merged = false;
    expect(prStatus(settings(), observePr(settings(), 17)).disposition).toBe('Closed without merge');
    f.pull.state = 'open'; f.pull.draft = false;
    expect(prStatus(settings(), observePr(settings(), 17)).disposition).toContain('Open');
    const state = canonicalState(); state.assignment = null; state.binding = null;
    f.issues.get(8)!.body = replaceBodyState(canonicalText, state);
    expect(projectTaskStatus(settings(), 8).owner).toBe('Unassigned');
    f.issues.get(8)!.body = canonicalText;
    expect(prStatus(settings(), observePr(settings(), 17)).owner).toContain('Unknown');
    expect(() => replaceBodyState(metadataStart+'\n'+metadataEnd, state)).toThrow('Missing');
  });
});

function legacyRecords() {
  const fields = { schemaVersion: 1, owner: 'legacy-worker', workCycle: 1 };
  const primary = { ...fields, kind: 'assignment', requestId: 'legacy-owned', issue: taskUrl(), role: 'implementer', requirements: canonicalState().requirements };
  const related = { ...fields, assignmentRequestId: 'legacy-owned' };
  const entries = [primary,
    { ...related, kind: 'binding-receipt', requestId: 'actual-binding', threadId: actors.implementer.sessionId, link: 't3-thread://v2/env/actual' },
    { ...related, kind: 'requirements-reconcile', requestId: 'old-reconciliation', requirements: primary.requirements }];
  return entries.map((record, i) => ({ id: i + 1, user: { login: 'blitz-1306' }, created_at: bodyTime, html_url: taskUrl()+'#issuecomment-'+i,
    body: `<!-- project-24-7:${record.kind}:v1 -->\n\`\`\`json\n${JSON.stringify(record)}\n\`\`\`` }));
}

it('migrates only the actual legacy assignment/binding, preserves snapshot provenance, and rejects ambiguous or foreign history', () => {
  const input = { projectId: 'sample', issue: 8, expectedVersion: 0, requestId: 'legacy-to-body', action: 'reconcile' };
  f.issues.get(8)!.body = canonicalText+'\nNew requirement.\n';
  f.comments.set(8, legacyRecords());
  expect(update(input).status).toBe('recorded');
  expect(f.state().assignment).toMatchObject({ id: 'legacy-owned', owner: 'legacy-worker', sessionId: actors.implementer.sessionId });
  expect(f.state().legacy.references).toHaveLength(3);
  expect(f.state().requirementsHistory[0].requirements.snapshot).toBe(canonicalText);
  expect(update({ projectId: 'sample', issue: 8, requestId: input.requestId, action: 'retry' })).toMatchObject({ changed: false, status: 'recorded' });
  const failures = ['duplicate', 'no-binding', 'wrong-session', 'wrong-role', 'wrong-issue', 'wrong-cycle'];
  for (const failure of failures) {
    f = githubFixture(); f.issues.get(8)!.body = canonicalText;
    const entries = legacyRecords();
    if (failure === 'duplicate') entries.push({ ...entries[0], id: 99 });
    if (failure === 'no-binding') entries.splice(1, 1);
    for (const entry of entries) {
      const json = /```json\n([\s\S]*?)\n```/.exec(entry.body)!;
      const value = JSON.parse(json[1]);
      if (value.kind === 'binding-receipt' && failure === 'wrong-session') value.threadId = 'foreign';
      if (value.kind === 'binding-receipt' && failure === 'wrong-cycle') value.workCycle = 2;
      if (value.kind === 'assignment' && failure === 'wrong-role') value.role = 'reviewer';
      if (value.kind === 'assignment' && failure === 'wrong-issue') value.issue = taskUrl(12);
      entry.body = entry.body.replace(json[1], JSON.stringify(value));
    }
    f.comments.set(8, entries);
    expect(() => update(input)).toThrow(/Legacy/);
  }
  f = githubFixture(); f.issues.get(8)!.body = canonicalText;
  f.comments.set(8, legacyRecords().slice(0, 2));
  expect(update(input).status).toBe('recorded');
});

it('reconciles unassigned child scope without inventing ownership and enforces parent prerequisites', () => {
  const input = { projectId: 'sample', issue: 12, expectedVersion: 0, requestId: 'child-reconcile', action: 'reconcile' };
  expect(update(input).status).toBe('recorded');
  expect(f.state(12).assignment).toBeNull();
  expect(projectTaskStatus(settings(), 12).owner).toBe('Unassigned');
  const state = f.state(); state.assignment!.active = false; f.setState(state);
  expect(projectTaskStatus(settings(), 8).owner).toBe('Unassigned');
  f = githubFixture();
  expect(() => update(input, { role: 'implementer', sessionId: 'other' })).toThrow('ownership');
  f = githubFixture(); f.issues.get(8)!.body = canonicalText;
  expect(() => update(input)).toThrow('Canonical parent BODY');
  f = githubFixture(); settings().pilot = undefined;
  expect(() => update(input)).toThrow('outside existing parent scope');
  f = githubFixture();
  expect(() => update({ ...input, issue: 18 })).toThrow('outside existing parent scope');
  f.issues.get(8)!.number = 99;
  expect(() => update(base('wrong-issue-response', 'reconcile'))).toThrow('another issue');
});

it('handles an empty native body observed during reconciliation without inventing requirements', () => {
  let reads = 0;
  const issue = f.issues.get(8)!;
  const original = issue.body;
  f.hook((endpoint, patch) => {
    if (!patch && endpoint.endsWith('/issues/8')) {
      reads++;
      if (reads === 2) Object.assign(issue, { body: null });
      if (reads === 3) issue.body = original;
    }
  });
  expect(() => update(base('empty-observation', 'reconcile'))).toThrow('lacks canonical');
  expect(f.calls.some(call => call.patch)).toBe(false);
});

it('preserves pending result when candidate/cycle/requirements change during publication', () => {
  f.afterWrite(endpoint => { if (endpoint.endsWith('/issues/8')) f.pull.head.sha = previousSha; });
  expect(() => update(result())).toThrow('Publication pending');
  expect(f.state().requests.at(-1)?.publication?.status).toBe('pending');
  for (const mode of ['initial-requirements', 'initial-cycle', 'late-requirements', 'late-cycle', 'confirmed-head']) {
    f = githubFixture(); let sourceWrites = 0; let targetWritten = false; let sourceReads = 0; let done = false;
    f.afterWrite(endpoint => {
      if (endpoint.endsWith('/issues/8')) { sourceWrites++; if (mode === 'confirmed-head' && sourceWrites === 2) f.pull.head.sha = previousSha; }
      if (endpoint.endsWith('/pulls/17')) { targetWritten = true; sourceReads = 0; }
    });
    f.hook((endpoint, patch) => {
      if (patch || !endpoint.endsWith('/issues/8') || done) return;
      const initial = mode.startsWith('initial') && sourceWrites === 1 && ++sourceReads === 2;
      const late = mode.startsWith('late') && targetWritten && ++sourceReads === 3;
      if (!initial && !late) return;
      done = true;
      if (mode.endsWith('requirements')) f.issues.get(8)!.body += '\nChanged after record.\n';
      else { const state = f.state(); state.assignment!.workCycle++; f.setState(state); }
    });
    expect(() => update(result())).toThrow(/Publication pending/);
    expect(f.state().requests.at(-1)?.publication?.status).toBe('pending');
  }
});

it('keeps failed/blocked independent decisions visible and rejects each invalid assignment boundary', () => {
  settings().outcomes[0].source = 'decision'; assign();
  for (const verdict of ['failed', 'blocked']) {
    expect(decide({ ...decision('verdict-'+verdict), verdict }).ready).toBe(false);
    const failed = prStatus(settings(), observePr(settings(), 17));
    expect(failed.rows[0].verdict).toBe(verdict);
    expect(failed.wait).toContain(failed.rows[0].status);
    expect(failed.next).toBe(failed.rows[0].next);
    const screen = projectTaskStatus(settings(), 8);
    const state = f.state(); state.progress = { sha: candidateSha, at: bodyTime, reason: 'Handoff', next: 'Observe', trigger: 'Event', evidence: [], slices: [] }; f.setState(state);
    expect(screen.requirementsCurrent).toBe(true);
    expect(taskStatusMarkdown(projectTaskStatus(settings(), 8))).toContain(verdict === 'failed' ? '❌ failed' : '⛔ blocked');
  }
  const mutators = [
    (s: ReturnType<typeof canonicalState>) => { s.decisionAssignments[0].active = false; },
    (s: ReturnType<typeof canonicalState>) => { s.decisionAssignments[0].role = 'reviewer'; },
    (s: ReturnType<typeof canonicalState>) => { s.decisionAssignments[0].sessionId = 'foreign'; },
    (s: ReturnType<typeof canonicalState>) => { s.decisionAssignments[0].workCycle = 2; },
    (s: ReturnType<typeof canonicalState>) => { s.assignment = null; },
    (s: ReturnType<typeof canonicalState>) => { s.assignment!.active = false; },
    (s: ReturnType<typeof canonicalState>) => { s.assignment!.sessionId = actors.acceptor.sessionId; },
  ];
  const baseline = f.state();
  for (const change of mutators) { const state = structuredClone(baseline); change(state); f.setState(state); expect(() => decide(decision('invalid'))).toThrow('assignment/cycle/scope'); }
  f.setState(baseline);
  settings().decisionRoles = undefined;
  expect(() => decide(decision('no-role-contract'))).toThrow('assignment/cycle/scope');
});


it('keeps unknown/failure worker outcomes truthful and observes native review blockers over a recorded review', () => {
  for (const verdict of ['pending', 'failed', 'blocked', 'unknown']) {
    const input = result('worker-'+verdict); input.progress.outcomes[0].verdict = verdict;
    expect(update(input).ready).toBe(false);
    expect(prStatus(settings(), observePr(settings(), 17)).rows[0].verdict).toBe(verdict);
  }
  f = githubFixture(); settings().outcomes[0].source = 'review'; assign('native-review', 'review');
  expect(decide({ ...decision('review'), purpose: 'review', assignmentId: 'native-review' }, actors.reviewer).ready).toBe(false);
  f.reviews.push({ id: 1, commit_id: candidateSha, state: 'CHANGES_REQUESTED', user: { login: 'native-independent' }, html_url: f.pull.html_url+'#review' });
  expect(prStatus(settings(), observePr(settings(), 17)).rows[0].verdict).toBe('blocked');
});

it('handles missing source metadata, null native bodies and unknown declared scope without fabricated evidence', () => {
  settings().scopeLabel = undefined;
  settings().pilot = undefined;
  expect(readinessMarkdown(prStatus(settings(), observePr(settings(), 17)))).toContain('expected source: unknown');
  f = githubFixture(); Object.assign(f.pull, { body: null });
  expect(prCheck(settings(), 17)).toMatchObject({ ready: false, published: true });
  f = githubFixture(); let reads = 0;
  f.hook((endpoint, patch) => { if (!patch && endpoint.endsWith('/pulls/17') && ++reads === 5) Object.assign(f.pull, { body: null }); });
  expect(prCheck(settings(), 17).ready).toBe(false);
  f = githubFixture();
  expect(() => publishReadiness(settings(), 17, candidateSha, { text: '<!-- project-24-7:readiness:end -->', expectedBodyHash: '0'.repeat(64) })).toThrow('Invalid guarded');
});

it('releases the actual stopped legacy primary without impersonating it or inventing ownership', () => {
  f.issues.get(8)!.body = canonicalText;
  f.comments.set(8, legacyRecords());
  const input = { projectId: 'sample', issue: 8, expectedVersion: 0, requestId: 'retire-legacy', action: 'release',
    assignmentId: 'legacy-owned', workCycle: 1, disposition: 'stopped', reason: 'Native thread is stopped', reference: 't3-thread://v2/env/actual' };
  expect(() => update({ ...input, assignmentId: 'foreign' }, actors.coordinator)).toThrow('Current primary');
  expect(update(input, actors.coordinator)).toMatchObject({ status: 'recorded', changed: true });
  expect(f.state().assignmentHistory?.[0]).toMatchObject({ assignment: { id: 'legacy-owned', owner: 'legacy-worker', sessionId: actors.implementer.sessionId, active: true }, disposition: 'stopped' });
  expect(f.state().legacy.references).toHaveLength(3);
  expect(f.state().assignment?.active).toBe(false);
});

it('fails closed without an issue-specific contract or configured shared defaults', () => {
  const config = settings();
  config.contracts = undefined; config.taskDefaults = undefined;
  expect(() => readinessForIssue(config, 29)).toThrow('shared taskDefaults');
  config.pilot = undefined;
  expect(() => readinessForIssue(config, 8)).toThrow('shared taskDefaults');
});

it('disposes only the original actor’s stale pending receipt and preserves its provenance', () => {
  update(result());
  const interrupted = f.state();
  interrupted.requests.at(-1)!.publication!.status = 'pending';
  f.setState(interrupted);
  const before = f.state().requests.find(r => r.id === 'own-result')!;
  f.pull.head.sha = previousSha;
  const input = { ...base('dispose', 'supersede-publication'), receiptId: 'own-result', pr: 17, originalSha: candidateSha, workCycle: 1, observedHead: previousSha, reason: 'Candidate moved', reference: taskUrl() };
  expect(() => update(input, { role: 'implementer', sessionId: 'foreign' })).toThrow('ownership');
  for (const changed of [{ receiptId: 'missing' }, { pr: 18 }, { originalSha: previousSha }, { workCycle: 2 }]) expect(() => update({ ...input, ...changed })).toThrow('Matching pending');
  expect(() => update({ ...input, observedHead: candidateSha })).toThrow('Observed PR head');
  expect(() => update({ ...input, expectedVersion: 0 })).toThrow('Stale BODY version');
  expect(() => update({ ...input, projectId: 'foreign' })).toThrow('Project has no');
  f.pull.head.sha = candidateSha;
  expect(() => update({ ...input, observedHead: candidateSha })).toThrow('Observed PR head');
  f.pull.head.sha = previousSha;
  f.pull.number = 18;
  expect(() => update(input)).toThrow('Observed PR head');
  f.pull.number = 17;
  let reads = 0;
  f.hook((endpoint, patch) => { if (!patch && endpoint.endsWith('/issues/8') && ++reads === 2) f.issues.get(8)!.body += 'concurrent edit'; });
  expect(() => update(input)).toThrow('Canonical write failed');
  f.hook();
  f.issues.get(8)!.body = f.issues.get(8)!.body.replace('concurrent edit', '');
  expect(update(input)).toMatchObject({ status: 'recorded', changed: true });
  const after = f.state().requests.find(r => r.id === 'own-result')!;
  expect(after).toMatchObject({ ...before, publication: { ...before.publication, status: 'superseded', disposition: { actorRole: 'implementer', originalHead: candidateSha, observedHead: previousSha, reason: 'Candidate moved', reference: taskUrl() } } });
  expect(update({ projectId: 'sample', issue: 8, requestId: 'dispose', action: 'retry' })).toMatchObject({ changed: false });
  expect(() => update({ projectId: 'sample', issue: 8, requestId: 'own-result', action: 'retry' })).toThrow('superseded');
  expect(projectTaskStatus(settings(), 8).publication).toContainEqual(expect.objectContaining({ requestId: 'own-result', status: 'superseded' }));
  expect(prStatus(settings(), observePr(settings(), 17)).publication).toContain('Historical superseded');
});

it('lets the primary owner disposition a review receipt and rejects races before writing', () => {
  assign('review-assignment', 'review');
  f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw new Error('outage'); });
  const original = { ...decision('review-receipt'), assignmentId: 'review-assignment', purpose: 'review' };
  expect(() => decide(original, actors.reviewer)).toThrow('Publication pending');
  f.hook();
  f.pull.head.sha = previousSha;
  const input = { ...base('review-dispose', 'supersede-publication'), receiptId: original.requestId, pr: 17, originalSha: candidateSha, workCycle: 1, observedHead: previousSha, reason: 'Head moved', reference: taskUrl() };
  let headReads = 0;
  f.hook((endpoint, patch) => { if (!patch && endpoint.endsWith('/pulls/17') && ++headReads === 2) f.pull.head.sha = candidateSha; });
  expect(() => update(input)).toThrow('Canonical write failed');
  expect(f.state().requests.find(r => r.id === original.requestId)?.publication?.status).toBe('pending');
  f.hook(); f.pull.head.sha = previousSha;
  expect(update(input)).toMatchObject({ status: 'recorded' });
  expect(f.state().decisions.find(d => d.id === original.requestId)).toMatchObject({ sha: candidateSha, verdict: 'passed' });
  expect(update({ projectId: 'sample', issue: 8, requestId: input.requestId, action: 'retry' })).toMatchObject({ changed: false });
});

it.each(['completion', 'failure'])('preserves supersession when an in-flight publication resumes through %s', path => {
  update(result());
  const pending = f.state();
  pending.requests.at(-1)!.publication!.status = 'pending';
  pending.requests.at(-1)!.publication!.error = 'Original failure is unknown';
  f.setState(pending);
  let pullWritten = false;
  let issueReads = 0;
  let superseded: ReturnType<typeof f.state> | undefined;
  f.hook((endpoint, patch) => {
    if (endpoint.endsWith('/pulls/17') && patch) {
      pullWritten = true;
      if (path === 'failure') {
        f.hook(); f.pull.head.sha = previousSha;
        update({ ...base('concurrent-disposition', 'supersede-publication'), receiptId: 'own-result', pr: 17, originalSha: candidateSha, workCycle: 1, observedHead: previousSha, reason: 'Head moved', reference: taskUrl() });
        superseded = f.state();
        throw new Error('Publication outcome uncertain');
      }
    }
    if (path === 'completion' && pullWritten && !patch && endpoint.endsWith('/issues/8') && ++issueReads === 3) {
      f.hook(); f.pull.head.sha = previousSha;
      update({ ...base('concurrent-disposition', 'supersede-publication'), receiptId: 'own-result', pr: 17, originalSha: candidateSha, workCycle: 1, observedHead: previousSha, reason: 'Head moved', reference: taskUrl() });
      superseded = f.state();
    }
  });
  expect(() => update({ projectId: 'sample', issue: 8, requestId: 'own-result', action: 'retry' })).toThrow('Publication superseded');
  expect(superseded).toBeDefined();
  expect(f.state()).toEqual(superseded);
  expect(f.state().requests.find(r => r.id === 'own-result')?.publication).toMatchObject({ status: 'superseded', error: 'Original failure is unknown', disposition: { originalHead: candidateSha, observedHead: previousSha } });
});
