import { data, mergeCalls, run, verbState } from '../fixtures/task-verb-fixture.js';
import * as child from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { migrateIssueRecords } from '../../src/publication/github-issue-record-migration.js';
import { issueProtocolState } from '../../src/publication/github-issue-records.js';
import { mergeResultCandidate } from '../fixtures/delivery/merge-result.js';

const nearBodyLimit = 65_000;
const candidate = () => mergeResultCandidate(vi.mocked(child.execFileSync));

function padDescription(issue: { body: string }) {
  issue.body = 'Background. ' + 'x'.repeat(nearBodyLimit - Buffer.byteLength(issue.body) - 14) + '\n\n' + issue.body;
  expect(Buffer.byteLength(issue.body)).toBe(nearBodyLimit);
}

it('recovers a lost delivery receipt, repairs labels and promotes a dependent on a closed near-cap issue', () => {
  const c = candidate();
  c.f.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'OPTIONAL', meaning: 'Optional report', source: 'result', next: 'Optional', requiredForDelivery: false });
  const actor = data.actors.coordinator;
  const issue = c.f.issues.get(8)!;
  Object.assign(c.f.pull, { merged: true, state: 'closed', merge_commit_sha: c.actual });
  issue.state = 'closed';
  padDescription(issue);
  migrateIssueRecords(c.f.config, actor, 8, 'comments');
  padDescription(issue);
  const description = issue.body;
  c.f.config.githubReadiness!.issueStateLabels = { 'in-progress': { name: 'in-progress', color: 'ededed' } };
  issue.labels = [{ name: 'in-progress' }, { name: 'external' }];
  const dependent = c.f.issues.get(11)!;
  dependent.labels = [{ name: 'waiting' }];
  const [upstream, downstream] = [8, 11].map(number => c.f.native.issues.get(number)!);
  upstream.blocking.nodes.push(downstream);
  downstream.blockedBy.nodes.push(upstream);
  const settings = readinessForIssue(c.f.config.githubReadiness!, 8);
  const deliver = () => run('deliver', { pr: 17 }, actor);
  c.f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8/comments') && issueProtocolState(settings, { ...issue })?.delivery) throw new Error('delivery POST response lost');
  });
  expect(deliver).toThrow('delivery POST response lost');
  expect(issue.labels).toContainEqual({ name: 'in-progress' });
  expect(dependent.labels).toContainEqual({ name: 'waiting' });
  c.f.afterWrite();
  expect(deliver()).toMatchObject({ merged: true, closed: true, refreshError: null, promoted: [11] });
  expect(issueProtocolState(settings, issue)?.delivery).toMatchObject({ pr: 17, sha: c.head, mergeCommit: c.actual });
  expect(issue.labels).toEqual([{ name: 'external' }]);
  expect(dependent.labels).toEqual([{ name: 'ready' }]);
  expect(mergeCalls()).toHaveLength(0);
  expect(vi.mocked(child.execFileSync).mock.calls.some(call => call[1]?.[0] === 'issue')).toBe(false);
  expect(verbState.branchExists).toBe(false);
  expect(issue.body).toBe(description);
});

it('converts and rolls back a near-cap issue with exact-head review and a pending publication', () => {
  const c = candidate();
  const issue = c.f.issues.get(8)!;
  const state = c.f.state();
  const pending = { id: 'pending-evidence', digest: 'a'.repeat(64), publication: {
    pr: 17, sha: c.head, workCycle: state.assignment!.workCycle, status: 'pending' as const, error: 'lost response',
  } };
  state.requests.push(pending);
  c.f.setState(state);
  padDescription(issue);
  const settings = readinessForIssue(c.f.config.githubReadiness!, 8);
  expect(state.decisions).toContainEqual(expect.objectContaining({ purpose: 'review', sha: c.head, verdict: 'passed' }));
  for (const storage of ['comments', 'body'] as const) {
    expect(migrateIssueRecords(c.f.config, data.actors.coordinator, 8, storage)).toMatchObject({ changed: true, mode: storage });
    const observed = issueProtocolState(settings, { ...issue })!;
    expect(observed).toMatchObject({ assignment: state.assignment, progress: state.progress, decisions: state.decisions });
    expect(observed.requests).toContainEqual(pending);
  }
  expect(Buffer.byteLength(issue.body)).toBeGreaterThanOrEqual(nearBodyLimit);
  expect(Buffer.byteLength(issue.body)).toBeLessThan(65_536);
});
