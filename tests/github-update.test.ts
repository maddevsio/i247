import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { inspect } from 'node:util';
import { execFileSync } from 'node:child_process';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGithubTools, callTool } from '../src/tools.js';
import { updateGithubTask, recordGithubDecision } from '../src/github-update.js';
import { confirmPrCheck, prStatus, prCheck, readinessMarkdown, publishReadiness } from '../src/pr-status.js';
import { observePr, readinessForIssue } from '../src/pr-observation.js';
import { projectTaskStatus, taskStatusMarkdown } from '../src/task-status.js';
import { replaceBodyState, metadataStart, metadataEnd } from '../src/github-body.js';
import { githubFixture, canonicalState, canonicalText, bodyTime, taskUrl } from './github-fixture.js';
import { actors, candidateSha, previousSha, configuration } from './fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
const settings = () => readinessForIssue(f.config.projects['project-24-7'].githubReadiness!, 8);
const tool = (actor = actors.implementer) => createGithubTools(f.config, actor);
const update = (input: unknown, actor = actors.implementer) => callTool(tool(actor), 'github.update', input) as { ready?: boolean; status: string; changed: boolean; version: number };
const decide = (input: unknown, actor = actors.acceptor) => callTool(tool(actor), 'github.decision', input) as { ready: boolean; changed: boolean };
const base = (id: string, action: string) => ({ projectId: 'project-24-7', issue: 8, requestId: id, expectedVersion: f.state().version, action });
const result = (id = 'own-result') => ({ ...base(id, 'progress'), pr: 17, workCycle: 1, progress: { sha: candidateSha, reason: 'Own verified result', next: 'Independent scoped review', trigger: 'Reviewer event',
  evidence: [taskUrl()], slices: [], outcomes: [{ id: 'SCOPE', verdict: 'passed', summary: 'Verified warm/miss paths', evidence: [taskUrl()] }] } });
function assign(id = 'accept-assignment', purpose = 'acceptance', requestId = 'assign-'+id) {
  return update({ ...base(requestId, 'assign-decision'), purpose, targetId: id, targetOwner: purpose+'-owner', targetRole: purpose === 'review' ? 'reviewer' : 'acceptor',
    targetSession: purpose === 'review' ? actors.reviewer.sessionId : actors.acceptor.sessionId, targetReference: 't3-thread://v2/environment/independent', scope: ['SCOPE'] }, actors.coordinator);
}
const decision = (id = 'decision') => ({ ...base(id, 'record'), assignmentId: 'accept-assignment', purpose: 'acceptance', pr: 17, sha: candidateSha, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [taskUrl()], reason: 'Own independent acceptance' });
function unassignedIssue12() {
  f.config.projects['project-24-7'].githubReadiness!.taskDefaults = configuration().projects['project-24-7'].githubReadiness!.taskDefaults;
  const state = canonicalState(12);
  state.assignment = null;
  state.binding = null;
  f.setState(state);
  return state;
}
beforeEach(() => { vi.mocked(execFileSync).mockReset(); f = githubFixture(); });

describe('result → canonical BODY → mandatory pr-check/publication/readback', () => {
  it('accepts the next result with thirty completed requests and retains the current receipt', () => {
    const state = f.state();
    state.requests = Array.from({ length: 30 }, (_, i) => ({ id: `old-${i}`, digest: 'a'.repeat(64), publication: null }));
    f.setState(state);
    expect(update(result())).toMatchObject({ status: 'published' });
    expect(f.state().requests).toHaveLength(30);
    expect(f.state().requests[0].id).toBe('old-1');
    expect(f.state().requests.at(-1)?.id).toBe('own-result');
  });

  it('publishes exact scoped worker evidence, returns ready only after current table, and retries without changing cycle/result', () => {
    const input = result();
    let observedStart = false;
    f.hook((endpoint, patch) => {
      if (patch && endpoint.endsWith('/pulls/17')) {
        observedStart = true;
        expect(f.state().requests.find(r => r.id === input.requestId)!.command).toMatchObject({ verb: 'task-result', alias: 'implementer-8', finishedAt: null, exit: null });
        expect(projectTaskStatus(settings(), 8).commands[0].summary).toBe('in flight: implementer-8 task-result since ' + f.state().requests[0].command!.startedAt.slice(11, 16));
      }
    });
    expect(update(input)).toMatchObject({ status: 'published', ready: true, changed: true });
    expect(observedStart).toBe(true);
    expect(f.state().requests[0].command).toMatchObject({ exit: 0, finishedAt: expect.any(String) });
    const retained = f.state(); const body = f.pull.body;
    expect(retained.progress).toMatchObject({ sha: candidateSha, role: 'implementer', sessionId: actors.implementer.sessionId, workCycle: 1 });
    expect(f.pull.body).toContain('✅ passed — worker result: Verified warm/miss paths');
    expect(f.pull.body).toContain('Worker declaration (historical)');
    expect(f.pull.body).toContain('scoped checks complete');
    expect(f.pull.body.startsWith('Human context before readiness.\n')).toBe(true);
    expect(update({ projectId: 'project-24-7', issue: 8, requestId: input.requestId, action: 'retry' })).toMatchObject({ status: 'published', ready: true, changed: false });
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
    const startedAt = f.state().requests[0].command!.startedAt;
    expect(f.state().requests[0].command).toMatchObject({ finishedAt: null, exit: null });
    expect(f.state().requests.at(-1)?.publication).toMatchObject({ status: 'pending', error: expect.any(String) });
    const pending = prStatus(settings(), observePr(settings(), 17));
    expect(pending.publication).toContain('own-result');
    expect(pending.next).toContain('Retry operation own-result');
    expect(pending.wait).toContain('Publication pending');
    expect(projectTaskStatus(settings(), 8)).toMatchObject({ phase: '⏳ pending — result recorded; publication incomplete', next: expect.stringContaining('own-result') });
    fail = false;
    const restartedTools = createGithubTools(f.config, actors.implementer);
    expect(callTool(restartedTools, 'github.update', { projectId: 'project-24-7', issue: 8, requestId: 'own-result', action: 'retry' })).toMatchObject({ ready: true });
    expect(callTool(restartedTools, 'github.update', { projectId: 'project-24-7', issue: 8, requestId: 'own-result', action: 'retry' })).toMatchObject({ ready: true });
    expect(f.state().assignment?.workCycle).toBe(1);
    expect(f.state().decisions).toEqual([]);
    expect(f.state().requests[0].command).toMatchObject({ startedAt, exit: 0, finishedAt: expect.any(String) });
    expect(f.state().requests.filter(r => r.id === 'own-result')).toHaveLength(1);
  });

  it.each([
    [Object.assign(new Error('Command failed: secret request body'), { stderr: Buffer.from('gh: Bad Gateway (HTTP 502) secret-token') }), 'GitHub API error (HTTP 502)'],
    [Object.assign(new Error('Command failed'), { stderr: 'gh: Forbidden (HTTP 403) private-body' }), 'GitHub API error (HTTP 403)'],
    [new Error('gh: Unprocessable Entity (HTTP 422) private-body'), 'GitHub API error (HTTP 422)'],
    [new Error('PR facts changed before publication: head, checks, reviews, issue; reconcile and explicitly retry'), 'Publication error: PR facts changed before publication: head, checks, reviews, issue'],
    [new Error('Issue changed before write: issue metadata version; reconcile and explicitly retry'), 'Publication error: Issue changed before write: issue metadata version'],
    [new Error('PR facts changed before publication: secret_token; reconcile and explicitly retry'), 'Publication error: PR facts changed before publication'],
    [new TypeError('private-body'), 'TypeError: publication failed; no safe diagnostic fact available'],
    [Object.assign(new Error('private-body'), { name: 'secret-token' }), 'Unknown error: publication failed; no safe diagnostic fact available'],
    ['secret-token', 'Unknown error: publication failed; no safe diagnostic fact available'],
  ])('exposes only bounded diagnostic facts for publisher failure %# and keeps explicit retry', (failure, reason) => {
    f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw failure; });
    const input = result();
    let caught: unknown;
    try { update(input); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toContain(`Publication pending: ${reason}; canonical result preserved.`);
    expect(inspect(caught)).not.toMatch(/secret-token|private-body|secret request body/);
    const status = projectTaskStatus(settings(), 8);
    expect(status.publication).toEqual([expect.objectContaining({ requestId: input.requestId, status: 'pending', error: reason })]);
    expect(String(reason).length).toBeLessThanOrEqual(200);
    expect(JSON.stringify(status.publication)).not.toMatch(/secret-token|private-body/);
    expect(f.state().progress?.sha).toBe(candidateSha);
    f.hook();
    expect(update({ projectId: 'project-24-7', issue: 8, requestId: input.requestId, action: 'retry' }).status).toBe('published');
    expect(f.state().assignment?.workCycle).toBe(1);
    expect(f.state().requests).toHaveLength(1);
    expect(f.state().requests[0].publication?.error).toBeNull();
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
    expect(update({ projectId: 'project-24-7', issue: 8, requestId: 'own-result', action: 'retry' }).status).toBe('published');
    expect(prStatus(settings(), observePr(settings(), 17)).publication).toBe('No pending publication observed');
    expect(prCheck(settings(), 17)).toMatchObject({ ready: true, published: true });
  });

  it('recovers two pending publications oldest first without mutual refusal', () => {
    assign('review-assignment', 'review');
    const oldest = result('z-oldest');
    update(oldest);
    const younger = { ...decision('a-younger'), assignmentId: 'review-assignment', purpose: 'review' };
    decide(younger, actors.reviewer);
    const interrupted = f.state();
    interrupted.requests.filter(r => r.publication).forEach(r => { r.publication!.status = 'pending'; r.command!.finishedAt = null; });
    f.setState(interrupted);
    const retry = (requestId: string) => callTool(tool(requestId === oldest.requestId ? actors.implementer : actors.reviewer), requestId === oldest.requestId ? 'github.update' : 'github.decision', { projectId: 'project-24-7', issue: 8, requestId, action: 'retry' });
    const writes = () => f.calls.filter(c => c.patch).length;
    const before = writes();
    expect(() => retry(younger.requestId)).toThrow('wait for implementer-8 task-result z-oldest to finish');
    expect(writes()).toBe(before);
    const status = projectTaskStatus(settings(), 8);
    expect(status.next).toContain('may retry now: z-oldest');
    expect(status.next).not.toContain(younger.requestId);
    expect(taskStatusMarkdown(status).split('<details>')[0]).toContain('may retry now: z-oldest');
    expect(retry(oldest.requestId)).toMatchObject({ status: 'published' });
    expect(projectTaskStatus(settings(), 8).next).toContain('may retry now: a-younger');
    expect(retry(younger.requestId)).toMatchObject({ status: 'published' });
  });

  it('reports a changed publication when native facts change during confirmation', () => {
    settings().outcomes[0].source = 'ci';
    const input = result(); input.progress.outcomes = [];
    update(input);
    const state = f.state(); state.requests.at(-1)!.publication!.status = 'pending'; f.setState(state);
    f.afterWrite(endpoint => { if (endpoint.endsWith('/issues/8')) f.checks[0].conclusion = 'failure'; });
    expect(update({ projectId: 'project-24-7', issue: 8, requestId: input.requestId, action: 'retry' })).toMatchObject({ changed: true, ready: true });
    f.afterWrite();
    expect(prCheck(settings(), 17).ready).toBe(false);
    expect(f.pull.body).toContain('❌ failed');
  });

  it('reports uncertain target readback, tolerates unavailable error persistence, and never claims rollback', () => {
    f.afterWrite(endpoint => { if (endpoint.endsWith('/pulls/17')) f.pull.body = 'Concurrent prose after write'; });
    expect(() => update(result())).toThrow('Publication error: Publication readback mismatch');
    expect(projectTaskStatus(settings(), 8).publication[0].error).toBe('Publication error: Publication readback mismatch');
    expect(f.state().progress).not.toBeNull();
    f.afterWrite();
    expect(update({ projectId: 'project-24-7', issue: 8, requestId: 'own-result', action: 'retry' }).ready).toBe(true);
    expect(update({ projectId: 'project-24-7', issue: 8, requestId: 'own-result', action: 'retry' }).ready).toBe(true);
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

  it('names the concurrent metadata version before a write and does not overwrite the competing writer', () => {
    let reads = 0;
    f.hook((endpoint, patch) => {
      if (endpoint.endsWith('/issues/8') && !patch && ++reads === 2) {
        const state = f.state(); state.version++; f.setState(state);
      }
    });
    expect(() => update(result())).toThrow('Issue changed before write: issue metadata version');
    expect(f.state().progress).toBeNull();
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
    expect(() => update({ projectId: 'project-24-7', issue: 8, requestId: 'absent', action: 'retry' })).toThrow('Unknown/legacy');
    expect(() => decide({ projectId: 'project-24-7', issue: 8, requestId: input.requestId, action: 'retry' })).toThrow('Unknown/legacy');
    const state = f.state(); state.requests[0].operation = '{"action":"retry"}'; f.setState(state);
    expect(() => update({ projectId: 'project-24-7', issue: 8, requestId: input.requestId, action: 'retry' })).toThrow('recursive');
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
    expect(decide(decision())).toMatchObject({ ready: true });
    expect(decide({ projectId: 'project-24-7', issue: 8, requestId: 'decision', action: 'retry' })).toMatchObject({ changed: false });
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
    expect(decide({ ...decision('cycle2-decision'), assignmentId: 'cycle2', workCycle: 2 }).ready).toBe(true);
    expect(f.state().decisions).toHaveLength(2);
  });

  it('denies coordinator evidence and self/unknown role assignment, and scopes new ownership without duplicate claims', () => {
    const assignment = { ...base('assign', 'assign-decision'), purpose: 'review', targetId: 'review', targetOwner: 'reviewer', targetRole: 'reviewer', targetSession: actors.implementer.sessionId, targetReference: 't3-thread://v2/env/thread', scope: ['SCOPE'] };
    expect(() => update(assignment, actors.coordinator)).toThrow('non-independent');
    expect(() => update({ ...assignment, targetRole: 'unknown', targetSession: 'other' }, actors.coordinator)).toThrow('Unknown');
    expect(() => update(assignment)).toThrow('Only configured coordinator');
    const state = f.state(); state.assignment!.active = false; f.setState(state);
    expect(() => update(assignment, actors.coordinator)).toThrow('Active primary');
    const newAssignment = { projectId: 'project-24-7', issue: 18, expectedVersion: 0, requestId: 'cache-assignment', action: 'assign', targetId: 'ci18-owner', targetOwner: 'ci07', targetRole: 'implementer', targetSession: 'actual-ci-thread', targetReference: 't3-thread://v2/env/ci', scope: ['SCOPE'] };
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

  it.each(['## Outcome and problem\n\nCurrent child requirements after manual refinement.\n', '## Цель\nНазначить задачу.\n## Сделать\nПроверить результат.\n', 'Plain child requirements.', readFileSync('.github/ISSUE_TEMPLATE/task.md', 'utf8')])('assigns changed child requirements atomically: %s', text => {
    const state = unassignedIssue12();
    const parent = f.state(); parent.assignment!.active = false; f.setState(parent);
    const issue = f.issues.get(12)!;
    issue.body = replaceBodyState(text, state);
    const untouched = issue.body;
    const input = { projectId: 'project-24-7', issue: 12, expectedVersion: state.version, requestId: 'fresh-child-owner', action: 'assign',
      targetId: 'child-implementation', targetOwner: 'fresh-worker', targetRole: 'implementer', targetSession: actors.implementer.sessionId,
      targetReference: 't3-thread://v2/environment/fresh-worker', scope: ['TASK-RESULT'] };
    expect(() => update(input)).toThrow('Only coordinator');
    expect(() => update({ ...input, scope: ['FOREIGN'] }, actors.coordinator)).toThrow('outside configured');
    expect(() => update({ ...input, expectedVersion: 0 }, actors.coordinator)).toThrow('Stale BODY version');
    expect(issue.body).toBe(untouched);
    expect(update(input, actors.coordinator)).toMatchObject({ status: 'recorded', version: 3 });
    const assigned = f.state(12);
    expect(assigned.requirements.snapshot).toBe(text.startsWith('## Outcome and problem') ? text : text.trim());
    expect(assigned.requirements.hash).toBe(createHash('sha256').update(assigned.requirements.snapshot).digest('hex'));
    expect(assigned.requirementsHistory).toEqual([{ requirements: state.requirements, reference: taskUrl(12), at: state.updatedAt }]);
    expect(assigned.assignment).toMatchObject({ id: input.targetId, sessionId: actors.implementer.sessionId, workCycle: 1, scope: input.scope });
    expect(assigned.binding?.link).toBe(input.targetReference);
    expect(assigned.progress).toBeNull(); expect(assigned.decisions).toEqual([]);
    expect(update(input, actors.coordinator)).toMatchObject({ changed: false, version: 3 });
    expect(f.state(12)).toEqual(assigned);
    expect(() => update({ ...input, requestId: 'duplicate-child-owner', expectedVersion: assigned.version }, actors.coordinator)).toThrow('no duplicate ownership');
    const progress = { ...result('fresh-child-result'), issue: 12, expectedVersion: assigned.version,
      progress: { ...result().progress, outcomes: [{ id: 'TASK-RESULT', verdict: 'passed', summary: 'Own current result', evidence: [taskUrl(12)] }] } };
    expect(update(progress)).toMatchObject({ status: 'published' });
    expect(f.state(12).progress).toMatchObject({ assignmentId: input.targetId, requirementsHash: assigned.requirements.hash, sessionId: actors.implementer.sessionId });
    expect(f.state().assignment?.active).toBe(false);
  });

  it('does not assign a child when requirements change between observation and write', () => {
    const state = unassignedIssue12();
    const issue = f.issues.get(12)!;
    issue.body += '\nCurrent human requirements before assignment.\n';
    let reads = 0;
    f.hook((endpoint, patch) => {
      if (!patch && endpoint.endsWith('/issues/12') && ++reads === 2) issue.body += '\nConcurrent human requirement.\n';
    });
    expect(() => update({ projectId: 'project-24-7', issue: 12, expectedVersion: state.version, requestId: 'racing-child-owner', action: 'assign',
      targetId: 'child-owner', targetOwner: 'worker', targetRole: 'implementer', targetSession: actors.implementer.sessionId,
      targetReference: 't3-thread://v2/environment/worker', scope: ['TASK-RESULT'] }, actors.coordinator)).toThrow('Canonical write failed or uncertain');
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
    const issue = f.issues.get(8)!;
    const previous = issue.body;
    issue.body += '\nnew requirements';
    expect(() => decide(decision())).toThrow('requirements changed');
    issue.body = previous;
    expect(() => recordGithubDecision(f.config, actors.coordinator, decision())).toThrow('Forbidden');
    expect(() => update({ projectId: 'project-24-7', issue: 18, expectedVersion: 0, requestId: 'no-migrate', action: 'rework', pr: 17, workCycle: 1 }, actors.coordinator)).toThrow();
  });
});


describe('mandatory current table delivery gate and explicit prose guard', () => {
  it('publishes the issue 12 result and independent review from its own configured facts', () => {
    f.config.projects['project-24-7'].githubReadiness!.taskDefaults = configuration().projects['project-24-7'].githubReadiness!.taskDefaults;
    const state = canonicalState(12);
    state.assignment!.scope = ['TASK-RESULT'];
    f.setState(state);
    const input = { ...result('issue12-result'), issue: 12, progress: { ...result().progress,
      outcomes: [{ id: 'TASK-RESULT', verdict: 'passed', summary: 'Issue 12 evidence', evidence: [taskUrl(12)] }] } };
    expect(update(input)).toMatchObject({ ready: false, status: 'published' });
    expect(f.pull.body).toContain('Issue 12 evidence');
    expect(f.pull.body).toContain('TASK-RESULT');
    expect(f.pull.body).not.toContain('P8-OUTPUT');
    expect(f.state().progress).toBeNull();
    expect(f.state(12).progress?.sha).toBe(candidateSha);
    expect(update({ projectId: 'project-24-7', issue: 12, requestId: input.requestId, action: 'retry' }).status).toBe('published');
    const assigned = { projectId: 'project-24-7', issue: 12, expectedVersion: f.state(12).version, requestId: 'issue12-review-assignment', action: 'assign-decision', purpose: 'review', targetId: 'review-12', targetOwner: 'reviewer', targetRole: 'reviewer', targetSession: actors.reviewer.sessionId, targetReference: 't3-thread://v2/environment/independent', scope: ['TASK-REVIEW'] };
    update(assigned, actors.coordinator);
    const review = { projectId: 'project-24-7', issue: 12, expectedVersion: f.state(12).version, requestId: 'issue12-review', action: 'record', assignmentId: 'review-12', purpose: 'review', pr: 17, sha: candidateSha, workCycle: 1, scope: ['TASK-REVIEW'], verdict: 'passed', evidence: [taskUrl(12)], reason: 'Independent review' };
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
    const stale = prCheck(settings(), 17, previousSha);
    expect(stale).toMatchObject({ ready: false, published: false });
    expect(confirmPrCheck(settings(), 17, stale)).toBe(stale);
    expect(f.calls.filter(c => c.patch)).toHaveLength(writes);
    f.pull.body = '<!-- project-24-7:readiness:start -->';
    expect(prCheck(settings(), 17)).toMatchObject({ ready: false, published: false });
  });

  it('distinguishes successfully published blockers from readiness and observes later native facts', () => {
    expect(prCheck(settings(), 17)).toMatchObject({ ready: false, criteriaReady: false, published: true });
    settings().outcomes[0].source = 'ci';
    f.checks[0].status = 'in_progress';
    const changed = prCheck(settings(), 17);
    expect(changed.ready).toBe(false);
    expect(changed.blockers.some(b => b.criterion.includes('SCOPE'))).toBe(true);
    f.checks[0].status = 'completed';
    prCheck(settings(), 17);
    expect(prCheck(settings(), 17).ready).toBe(true);
    f.pull.body = 'Human removed table';
    expect(prCheck(settings(), 17)).toMatchObject({ ready: false, published: true, changed: true });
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

  it('shows optional task criteria and native merge disposition without inventing acceptance', () => {
    settings().outcomes.push({ id: 'PARENT', meaning: 'Separate parent outcome', source: 'decision', next: 'Later independent owner', requiredForDelivery: false });
    f.pull.merged = true; f.pull.state = 'closed'; f.pull.merge_commit_sha = previousSha;
    const status = prStatus(settings(), observePr(settings(), 17));
    expect(status.disposition).toContain(previousSha);
    expect(status.readiness).toContain('incomplete');
    expect(status.rows[0].verdict).toBe('unknown');
    expect(readinessMarkdown(status)).toContain('optional criterion');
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
  const input = { projectId: 'project-24-7', issue: 8, expectedVersion: 0, requestId: 'legacy-to-body', action: 'reconcile' };
  f.issues.get(8)!.body = canonicalText+'\nNew requirement.\n';
  f.comments.set(8, legacyRecords());
  expect(update(input).status).toBe('recorded');
  expect(f.state().assignment).toMatchObject({ id: 'legacy-owned', owner: 'legacy-worker', sessionId: actors.implementer.sessionId });
  expect(f.state().legacy.references).toHaveLength(3);
  expect(f.state().requirementsHistory[0].requirements.snapshot).toBe(canonicalText);
  expect(update({ projectId: 'project-24-7', issue: 8, requestId: input.requestId, action: 'retry' })).toMatchObject({ changed: false, status: 'recorded' });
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

it('rejects reconciliation without an assigned owner', () => {
  expect(() => update({ ...base('unassigned', 'reconcile'), issue: 11, expectedVersion: 0 })).toThrow('assignment ownership');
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

it('retires moved-head results and preserves pending recovery for cycle or requirements changes', () => {
  f.afterWrite(endpoint => { if (endpoint.endsWith('/issues/8')) f.pull.head.sha = previousSha; });
  expect(() => update(result())).toThrow('Publication pending');
  expect(f.state().requests.at(-1)?.publication?.status).toBe('superseded');
  for (const mode of ['initial-requirements', 'initial-cycle', 'late-requirements', 'late-cycle', 'confirmed-head']) {
    f = githubFixture(); let sourceWrites = 0; let targetWritten = false; let sourceReads = 0; let done = false;
    f.afterWrite(endpoint => {
      if (endpoint.endsWith('/issues/8')) { sourceWrites++; if (mode === 'confirmed-head' && sourceWrites === 2) f.pull.head.sha = previousSha; }
      if (endpoint.endsWith('/pulls/17')) { targetWritten = true; sourceReads = 0; }
    });
    f.hook((endpoint, patch) => {
      if (patch || done) return;
      const initial = mode.startsWith('initial') && sourceWrites === 1 && !targetWritten && endpoint.endsWith('/pulls/17');
      const late = mode.startsWith('late') && targetWritten && endpoint.endsWith('/issues/8') && ++sourceReads === 1;
      if (!initial && !late) return;
      done = true;
      if (mode.endsWith('requirements')) f.issues.get(8)!.body += '\nChanged after record.\n';
      else { const state = f.state(); state.assignment!.workCycle++; f.setState(state); }
    });
    expect(() => update(result())).toThrow(/Publication pending/);
    expect(f.state().requests.at(-1)?.publication?.status).toBe(mode === 'confirmed-head' ? 'superseded' : 'pending');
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
  f.config.projects['project-24-7'].githubReadiness!.decisionRoles = undefined;
  expect(() => decide(decision('no-role-contract'))).toThrow('assignment/cycle/scope');
});


it('keeps unknown/failure worker outcomes truthful and observes native review blockers over a recorded review', () => {
  for (const verdict of ['pending', 'failed', 'blocked', 'unknown']) {
    const input = result('worker-'+verdict); input.progress.outcomes[0].verdict = verdict;
    expect(update(input).ready).toBe(false);
    expect(prStatus(settings(), observePr(settings(), 17)).rows[0].verdict).toBe(verdict);
  }
  f = githubFixture(); settings().outcomes[0].source = 'review'; assign('native-review', 'review');
  expect(decide({ ...decision('review'), purpose: 'review', assignmentId: 'native-review' }, actors.reviewer).ready).toBe(true);
  f.reviews.push({ id: 1, commit_id: candidateSha, state: 'CHANGES_REQUESTED', user: { login: 'native-independent' }, html_url: f.pull.html_url+'#review' });
  expect(prStatus(settings(), observePr(settings(), 17)).rows[0].verdict).toBe('blocked');
});

it('handles missing source metadata, null native bodies and unknown declared scope without fabricated evidence', () => {
  f.issues.get(8)!.body = canonicalText;
  expect(readinessMarkdown(prStatus(settings(), observePr(settings(), 17)))).toContain('expected source: [source]');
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
  const input = { projectId: 'project-24-7', issue: 8, expectedVersion: 0, requestId: 'retire-legacy', action: 'release',
    assignmentId: 'legacy-owned', workCycle: 1, disposition: 'stopped', reason: 'Native thread is stopped', reference: 't3-thread://v2/env/actual' };
  expect(() => update({ ...input, assignmentId: 'foreign' }, actors.coordinator)).toThrow('Current primary');
  expect(update(input, actors.coordinator)).toMatchObject({ status: 'recorded', changed: true });
  expect(f.state().assignmentHistory?.[0]).toMatchObject({ assignment: { id: 'legacy-owned', owner: 'legacy-worker', sessionId: actors.implementer.sessionId, active: true }, disposition: 'stopped' });
  expect(f.state().legacy.references).toHaveLength(3);
  expect(f.state().assignment?.active).toBe(false);
});

it('fails closed without an issue-specific contract or configured shared defaults', () => {
  const config = settings();
  config.taskDefaults = undefined;
  expect(() => readinessForIssue(config, 29)).toThrow('shared taskDefaults');
  expect(() => readinessForIssue(config, 8)).toThrow('shared taskDefaults');
});

it('refuses protected history overflow before any issue or PR write', () => {
  const state = f.state();
  state.assignmentHistory = Array.from({ length: 30 }, () => ({ assignment: { ...state.assignment! }, binding: null, progress: null,
    disposition: 'stopped', reason: 'Retained reference', reference: taskUrl(), at: bodyTime }));
  f.setState(state);
  expect(() => update({ ...base('release-saturated', 'release'), assignmentId: state.assignment!.id, workCycle: 1,
    disposition: 'stopped', reason: 'Release owner', reference: taskUrl() }, actors.coordinator)).toThrow('Metadata assignmentHistory limit 30');
  expect(f.calls.some(call => call.patch)).toBe(false);
});

it('observes native PR heads before pruning decisions and refuses thirty current-head decisions', () => {
  assign(); decide(decision());
  const state = f.state();
  state.decisions = Array.from({ length: 30 }, (_, i) => ({ ...state.decisions[0], id: `current-${i}` }));
  f.setState(state); f.calls.length = 0;
  expect(() => decide(decision('overflow'))).toThrow('Metadata decisions limit 30');
  expect(f.calls.some(call => call.endpoint.endsWith('/pulls/17'))).toBe(true);
  expect(f.calls.some(call => call.patch)).toBe(false);
});


it('reads historical project receipts, retries them under the new id and writes new receipts with the new id', () => {
  const input = result();
  update(input);
  const state = f.state();
  const receipt = state.requests.find(r => r.id === input.requestId)!;
  const legacy = { ...JSON.parse(receipt.operation!), projectId: 'sample' };
  receipt.operation = JSON.stringify(legacy);
  receipt.digest = createHash('sha256').update(JSON.stringify({ actor: actors.implementer, input: legacy })).digest('hex');
  f.setState(state);
  expect(projectTaskStatus(settings(), 8).owner).toBe('worker');
  expect(update({ projectId: 'project-24-7', issue: 8, requestId: input.requestId, action: 'retry' })).toMatchObject({ changed: false });
  expect(() => update({ ...input, progress: { ...input.progress, reason: 'Changed payload' } })).toThrow('different actor or payload');
  expect(() => update({ projectId: 'project-24-7', issue: 8, requestId: input.requestId, action: 'retry' }, actors.coordinator)).toThrow('different actor or payload');
  update(result('new-receipt'));
  expect(JSON.parse(f.state().requests.find(r => r.id === 'new-receipt')!.operation!).projectId).toBe('project-24-7');
});
