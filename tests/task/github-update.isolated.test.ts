import * as ownerGithubUpdateFixture from '../fixtures/github-update-fixture.js';
import { afterIssueFactsSaved } from '../fixtures/github-update/issue-installation.js';
import { parseIssueEvent } from '../../src/publication/github-issue-event.js';
import { throwExternalFailure } from '../fixtures/input/external-failure.js';
import * as checkout from '../../src/task/task-checkout.js';
import { inspect } from 'node:util';
import { expect, it, vi } from 'vitest';
import * as ownerGithubUpdate from '../../src/task/github-update.js';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';
import { prCheck, prStatus, readinessMarkdown } from '../../src/pr/pr-status.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { callTool, createGithubTools } from '../../src/tools/tools.js';

it('accepts the next result with thirty completed requests and retains the current receipt', () => {
  const state = ownerGithubUpdateFixture.updateState.f.state();
  state.requests = Array.from({ length: 30 }, (_, i) => ({ id: `old-${i}`, digest: 'a'.repeat(64), publication: null }));
  ownerGithubUpdateFixture.updateState.f.setState(state);
  expect(ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result())).toMatchObject({ status: 'published' });
  expect(ownerGithubUpdateFixture.updateState.f.state().requests).toHaveLength(30);
  expect(ownerGithubUpdateFixture.updateState.f.state().requests[0].id).toBe('old-1');
  expect(ownerGithubUpdateFixture.updateState.f.state().requests.at(-1)?.id).toBe('own-result');
});

it('publishes exact scoped worker evidence, returns ready only after current table, and retries without changing cycle/result', () => {
  const input = ownerGithubUpdateFixture.result();
  let observedStart = false;
  ownerGithubUpdateFixture.updateState.f.hook((endpoint, patch) => {
    if (!(patch && endpoint.endsWith('/pulls/17'))) {
      return;
    }

    observedStart = true;
    expect(ownerGithubUpdateFixture.updateState.f.state().requests.find(r => r.id === input.requestId)!.command).toMatchObject({ verb: 'task-impl', alias: 'worker', finishedAt: null, exit: null });
    expect(projectTaskStatus(ownerGithubUpdateFixture.settings(), 8).commands[0].summary).toBe('in flight: worker task-impl since ' + ownerGithubUpdateFixture.updateState.f.state().requests[0].command!.startedAt.slice(11, 16));
  });
  expect(ownerGithubUpdateFixture.update(input)).toMatchObject({ status: 'published', ready: true, changed: true });
  expect(observedStart).toBe(true);
  const command = ownerGithubUpdateFixture.updateState.f.state().requests[0].command;
  expect(command).toHaveProperty('exit', 0);
  expect(command).toHaveProperty('finishedAt', expect.any(String));
  const retained = ownerGithubUpdateFixture.updateState.f.state(); const body = ownerGithubUpdateFixture.updateState.f.pull.body;
  expect(retained.progress).toMatchObject({ sha: ownerGithubUpdateFixture.candidateSha, role: 'implementer', sessionId: ownerGithubUpdateFixture.actors.implementer.sessionId, workCycle: 1 });
  expect(retained.progress!.outcomes![0].summary).toBe('Verified warm/miss paths');
  expect(ownerGithubUpdateFixture.updateState.f.pull.body).not.toContain('Worker declaration');
  expect(ownerGithubUpdateFixture.updateState.f.pull.body).toContain('Own verified result');
  expect(ownerGithubUpdateFixture.updateState.f.pull.body).toContain('## Summary');
  expect(ownerGithubUpdateFixture.update({ projectId: 'example', issue: 8, requestId: input.requestId, action: 'retry' })).toMatchObject({ status: 'published', ready: true, changed: false });
  expect(ownerGithubUpdateFixture.updateState.f.state()).toEqual(retained); expect(ownerGithubUpdateFixture.updateState.f.pull.body).toBe(body);
  expect(ownerGithubUpdateFixture.updateState.f.calls.some(c => c.endpoint.includes('/comments') && c.patch)).toBe(false);
  const observed = projectTaskStatus(ownerGithubUpdateFixture.settings(), 8);
  expect(observed.source).toBe('installation');
  expect(observed.owner).toBe('worker');
  const timeline = ownerGithubUpdateFixture.updateState.f.comments.get(8) as { body: string }[];
  expect(timeline).toHaveLength(1);
  expect(parseIssueEvent(timeline[0].body)).toMatchObject({ event: 'ready_for_review', data: { head: ownerGithubUpdateFixture.candidateSha } });
});

it('retains recorded result on forced publisher failure and converges from stored retry after a fresh role-bound process', () => {
  let fail = true;
  ownerGithubUpdateFixture.updateState.f.hook((endpoint, patch) => { if (fail && patch && endpoint.endsWith('/pulls/17')) throw new Error('Injected API outage'); });
  const input = ownerGithubUpdateFixture.result();
  expect(() => ownerGithubUpdateFixture.update(input)).toThrow(/Publication pending.*own-result/);
  expect(ownerGithubUpdateFixture.updateState.f.state().progress?.sha).toBe(ownerGithubUpdateFixture.candidateSha);
  const startedAt = ownerGithubUpdateFixture.updateState.f.state().requests[0].command!.startedAt;
  expect(ownerGithubUpdateFixture.updateState.f.state().requests[0].command).toMatchObject({ finishedAt: null, exit: null });
  const publication = ownerGithubUpdateFixture.updateState.f.state().requests.at(-1)?.publication;
  expect(publication).toHaveProperty('status', 'pending');
  expect(publication).toHaveProperty('error', expect.any(String));
  const pending = prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17));
  expect(pending.publication).toContain('own-result');
  expect(pending.next).toContain('Retry operation own-result');
  expect(pending.wait).toContain('Publication pending');
  const pendingStatus = projectTaskStatus(ownerGithubUpdateFixture.settings(), 8);
  expect(pendingStatus.phase).toBe('⏳ pending — result recorded; publication incomplete');
  expect(pendingStatus.next).toContain('own-result');
  fail = false;
  const restartedTools = createGithubTools(ownerGithubUpdateFixture.updateState.f.config, ownerGithubUpdateFixture.actors.implementer);
  expect(callTool(restartedTools, 'github.update', { projectId: 'example', issue: 8, requestId: 'own-result', action: 'retry' })).toMatchObject({ ready: true });
  expect(callTool(restartedTools, 'github.update', { projectId: 'example', issue: 8, requestId: 'own-result', action: 'retry' })).toMatchObject({ ready: true });
  expect(ownerGithubUpdateFixture.updateState.f.state().assignment?.workCycle).toBe(1);
  expect(ownerGithubUpdateFixture.updateState.f.state().decisions).toEqual([]);
  const completed = ownerGithubUpdateFixture.updateState.f.state().requests[0].command;
  expect(completed).toMatchObject({ startedAt, exit: 0 });
  expect(completed).toHaveProperty('finishedAt', expect.any(String));
  expect(ownerGithubUpdateFixture.updateState.f.state().requests.filter(r => r.id === 'own-result')).toHaveLength(1);
});

it.each([
  [Object.assign(new Error('Command failed'), { stderr: 'gh: Forbidden (HTTP 403) private-body' }), 'GitHub API error (HTTP 403)'],
  [new Error('gh: Unprocessable Entity (HTTP 422) private-body'), 'GitHub API error (HTTP 422)'],
  [new Error('PR facts changed before publication: head, checks, reviews, issue; reconcile and explicitly retry'), 'Publication error: PR facts changed before publication: head, checks, reviews, issue'],
  [new Error('Issue changed before write: issue metadata version; reconcile and explicitly retry'), 'Publication error: Issue changed before write: issue metadata version'],
  [new Error('PR facts changed before publication: secret_token; reconcile and explicitly retry'), 'Publication error: PR facts changed before publication'],
  [new TypeError('private-body'), 'TypeError: publication failed; no safe diagnostic fact available'],
  [Object.assign(new Error('private-body'), { name: 'secret-token' }), 'Unknown error: publication failed; no safe diagnostic fact available'],
  ['secret-token', 'Unknown error: publication failed; no safe diagnostic fact available'],
])('exposes only bounded diagnostic facts for publisher failure %# and keeps explicit retry', (failure, reason) => {
  ownerGithubUpdateFixture.updateState.f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throwExternalFailure(failure); });
  const input = ownerGithubUpdateFixture.result();
  let caught: unknown;
  try { ownerGithubUpdateFixture.update(input); } catch (error) { caught = error; }
  expect(caught).toBeInstanceOf(Error);
  expect((caught as Error).message).toContain(`Publication pending: ${reason}; canonical result preserved.`);
  expect(inspect(caught)).not.toMatch(/secret-token|private-body|secret request body/);
  const status = projectTaskStatus(ownerGithubUpdateFixture.settings(), 8);
  expect(status.publication).toEqual([expect.objectContaining({ requestId: input.requestId, status: 'pending', error: reason })]);
  expect(String(reason).length).toBeLessThanOrEqual(200);
  expect(JSON.stringify(status.publication)).not.toMatch(/secret-token|private-body/);
  expect(ownerGithubUpdateFixture.updateState.f.state().progress?.sha).toBe(ownerGithubUpdateFixture.candidateSha);
  ownerGithubUpdateFixture.updateState.f.hook();
  expect(ownerGithubUpdateFixture.update({ projectId: 'example', issue: 8, requestId: input.requestId, action: 'retry' }).status).toBe('published');
  expect(ownerGithubUpdateFixture.updateState.f.state().assignment?.workCycle).toBe(1);
  expect(ownerGithubUpdateFixture.updateState.f.state().requests).toHaveLength(1);
  expect(ownerGithubUpdateFixture.updateState.f.state().requests[0].publication?.error).toBeNull();
});

it('shows an interrupted null-error publication and blocks the same gate until retry completes', () => {
  ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result());
  const interrupted = ownerGithubUpdateFixture.updateState.f.state();
  interrupted.requests.at(-1)!.publication!.status = 'pending';
  interrupted.requests.at(-1)!.publication!.error = null;
  ownerGithubUpdateFixture.updateState.f.setState(interrupted);
  const projection = prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17));
  expect(projection.publication).toContain('own-result');
  expect(projection.wait).toContain('Publication pending');
  expect(projection.next).toContain('own-result');
  expect(readinessMarkdown(projection)).not.toContain('Retry operation');
  const check = prCheck(ownerGithubUpdateFixture.settings(), 17);
  expect(check).toMatchObject({ ready: false, published: true, criteriaReady: false });
  expect(check.blockers).toContainEqual(projection.blockers[0]);
  expect(ownerGithubUpdateFixture.update({ projectId: 'example', issue: 8, requestId: 'own-result', action: 'retry' }).status).toBe('published');
  expect(prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17)).publication).toBe('No pending publication observed');
  expect(prCheck(ownerGithubUpdateFixture.settings(), 17)).toMatchObject({ ready: true, published: true });
});

it('recovers two pending publications oldest first without mutual refusal', () => {
  ownerGithubUpdateFixture.assign('review-assignment', 'review');
  const oldest = ownerGithubUpdateFixture.result('z-oldest');
  ownerGithubUpdateFixture.update(oldest);
  const younger = { ...ownerGithubUpdateFixture.decision('a-younger'), assignmentId: 'review-assignment', purpose: 'review' };
  ownerGithubUpdateFixture.decide(younger, ownerGithubUpdateFixture.actors.reviewer);
  const interrupted = ownerGithubUpdateFixture.updateState.f.state();
  interrupted.requests.filter(r => r.publication).forEach(r => { r.publication!.status = 'pending'; r.command!.finishedAt = null; });
  ownerGithubUpdateFixture.updateState.f.setState(interrupted);
  const retry = (requestId: string) => callTool(ownerGithubUpdateFixture.tool(requestId === oldest.requestId ? ownerGithubUpdateFixture.actors.implementer : ownerGithubUpdateFixture.actors.reviewer), requestId === oldest.requestId ? 'github.update' : 'github.decision', { projectId: 'example', issue: 8, requestId, action: 'retry' });
  const writes = () => ownerGithubUpdateFixture.updateState.f.calls.filter(c => c.patch).length;
  const before = writes();
  expect(() => retry(younger.requestId)).toThrow('wait for worker task-impl z-oldest to finish');
  expect(writes()).toBe(before);
  const status = projectTaskStatus(ownerGithubUpdateFixture.settings(), 8);
  expect(status.next).toContain('may retry now: z-oldest');
  expect(status.next).not.toContain(younger.requestId);
  expect(retry(oldest.requestId)).toMatchObject({ status: 'published' });
  expect(projectTaskStatus(ownerGithubUpdateFixture.settings(), 8).next).toContain('may retry now: a-younger');
  expect(retry(younger.requestId)).toMatchObject({ status: 'published' });
});

it('reports a changed publication when native facts change during confirmation', () => {
  ownerGithubUpdateFixture.settings().outcomes[0].source = 'ci';
  const input = ownerGithubUpdateFixture.result(); input.progress.outcomes = [];
  ownerGithubUpdateFixture.update(input);
  const state = ownerGithubUpdateFixture.updateState.f.state(); state.requests.at(-1)!.publication!.status = 'pending'; ownerGithubUpdateFixture.updateState.f.setState(state);
  const save = afterIssueFactsSaved(() => { ownerGithubUpdateFixture.updateState.f.checks[0].conclusion = 'failure'; });
  expect(ownerGithubUpdateFixture.update({ projectId: 'example', issue: 8, requestId: input.requestId, action: 'retry' })).toMatchObject({ changed: false, ready: true });
  save.mockRestore();
  expect(prCheck(ownerGithubUpdateFixture.settings(), 17).ready).toBe(false);
  expect(ownerGithubUpdateFixture.updateState.f.pull.body).toContain('- [ ] Full CI green');
});

it('reports uncertain target readback, tolerates unavailable error persistence, and never claims rollback', () => {
  ownerGithubUpdateFixture.updateState.f.afterWrite(endpoint => { if (endpoint.endsWith('/pulls/17')) ownerGithubUpdateFixture.updateState.f.pull.body = 'Concurrent prose after write'; });
  expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result())).toThrow('Publication error: Publication readback mismatch');
  expect(projectTaskStatus(ownerGithubUpdateFixture.settings(), 8).publication[0].error).toBe('Publication error: Publication readback mismatch');
  expect(ownerGithubUpdateFixture.updateState.f.state().progress).not.toBeNull();
  ownerGithubUpdateFixture.updateState.f.afterWrite();
  expect(ownerGithubUpdateFixture.update({ projectId: 'example', issue: 8, requestId: 'own-result', action: 'retry' }).ready).toBe(true);
  expect(ownerGithubUpdateFixture.update({ projectId: 'example', issue: 8, requestId: 'own-result', action: 'retry' }).ready).toBe(true);
  let broken = false;
  ownerGithubUpdateFixture.updateState.f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) { broken = true; throw new Error('Outage'); } if (broken) throw new Error('Still unavailable'); });
  const next = ownerGithubUpdateFixture.result('second-result'); next.progress.reason = 'Second implementation result';
  expect(() => ownerGithubUpdateFixture.update(next)).toThrow('Publication pending');
  ownerGithubUpdateFixture.updateState.f.hook();
  expect(ownerGithubUpdateFixture.updateState.f.state().requests.at(-1)?.publication?.status).toBe('pending');
});

it('rejects stale source SHA/cycle/requirements and identity spoofing before current readiness', () => {
  expect(() => ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.result(), workCycle: 2 })).toThrow('Stale work cycle');
  expect(() => ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.result(), progress: { ...ownerGithubUpdateFixture.result().progress, sha: ownerGithubUpdateFixture.previousSha } })).toThrow('Result SHA');
  expect(() => ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.result(), progress: { ...ownerGithubUpdateFixture.result().progress, outcomes: [{ id: 'FOREIGN', verdict: 'passed', summary: 'bad', evidence: [ownerGithubUpdateFixture.taskUrl()] }] } })).toThrow('outside owned');
  expect(() => ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.result(), role: 'coordinator' })).toThrow();
  expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result(), { role: 'implementer', sessionId: 'foreign' })).toThrow('ownership');
  expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result(), ownerGithubUpdateFixture.actors.coordinator)).toThrow('Forbidden: work.submit');
  expect(() => ownerGithubUpdate.recordGithubDecision(ownerGithubUpdateFixture.updateState.f.config, ownerGithubUpdateFixture.actors.implementer, ownerGithubUpdateFixture.decision())).toThrow('Forbidden');
  ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body += '\nChanged MAIN requirements.\n';
  expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result())).toThrow('requirements changed');
  const stale = prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17));
  expect(stale.rows[0].verdict).toBe('unknown');
  expect(stale.wait).toContain(stale.rows[0].status);
  expect(stale.next).toBe(stale.rows[0].next);
  expect(ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.base('reconcile-current', 'reconcile')).status).toBe('recorded');
  expect(ownerGithubUpdateFixture.updateState.f.state().requirementsHistory).toHaveLength(1);
  expect(() => ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.result(), expectedVersion: 0 })).toThrow('Stale issue facts version');
});

it('names the concurrent issue facts version without overwriting the competing writer', () => {
  const body = ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body;
  let reads = 0;
  ownerGithubUpdateFixture.updateState.f.hook((endpoint, patch) => {
    if (!(endpoint.endsWith('/issues/8') && !patch && ++reads === 2)) {
      return;
    }

    const state = ownerGithubUpdateFixture.updateState.f.state(); state.version++; ownerGithubUpdateFixture.updateState.f.setState(state, body);
  });
  expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result())).toThrow('Issue facts changed before persistence');
  expect(ownerGithubUpdateFixture.updateState.f.state().progress).toBeNull();
});

it('preserves the pending receipt through a sanitized transient publisher refusal', () => {
  const failure = Object.assign(new Error('secret request body'), { stderr: Buffer.from('HTTP 502 secret-token') });
  ownerGithubUpdateFixture.updateState.f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw failure; });
  const input = ownerGithubUpdateFixture.result();
  expect(() => ownerGithubUpdateFixture.update(input)).toThrow('GitHub temporarily unavailable');
  expect(ownerGithubUpdateFixture.updateState.f.state().requests.at(-1)?.publication?.status).toBe('pending');
  ownerGithubUpdateFixture.updateState.f.hook();
  expect(ownerGithubUpdateFixture.update({ projectId: 'example', issue: 8, requestId: input.requestId, action: 'retry' }).status).toBe('published');
});

it('requires the linked worker checkout for compatibility updates before publishing', () => {
  vi.mocked(checkout.bindTaskCheckout).mockImplementationOnce(() => { throw new Error('Task binding requires your linked worktree and its own branch'); });
  expect(() => ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result())).toThrow('Task binding requires your linked worktree');
  expect(ownerGithubUpdateFixture.updateState.f.calls.some(call => call.patch)).toBe(false);
  expect(ownerGithubUpdateFixture.updateState.f.state().progress).toBeNull();
});
