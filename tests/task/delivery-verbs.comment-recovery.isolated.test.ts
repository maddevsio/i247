import { data, deliveryCandidate, mergeCalls, run, verbState } from '../fixtures/task-verb-fixture.js';
import * as child from 'node:child_process';
import { parseIssueEvent } from '../../src/publication/github-issue-event.js';
import { expect, it, vi } from 'vitest';
import { wireMergeCandidate } from '../fixtures/delivery/merge-result.js';

const nearBodyLimit = 65_000;
function candidate() {
  const f = verbState.f;
  f.config.roles.coordinator.permissions.push('delivery.execute');
  deliveryCandidate();
  f.config.delivery = { ...f.config.delivery, freshness: 'merge-result' };
  f.config.githubReadiness!.delivery = { freshness: 'merge-result' };
  return wireMergeCandidate(f, vi.mocked(child.execFileSync));
}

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
  const description = issue.body;
  c.f.config.githubReadiness!.issueStateLabels = { 'in-progress': { name: 'in-progress', color: 'ededed' } };
  issue.labels = [{ name: 'in-progress' }, { name: 'external' }];
  const dependent = c.f.issues.get(11)!;
  dependent.labels = [{ name: 'waiting' }];
  const [upstream, downstream] = [8, 11].map(number => c.f.native.issues.get(number)!);
  upstream.blocking.nodes.push(downstream);
  downstream.blockedBy.nodes.push(upstream);
  const deliver = () => run('deliver', { pr: 17 }, actor);
  c.f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8/comments') && c.f.state().delivery) throw new Error('delivery POST response lost');
  });
  expect(deliver).toThrow('delivery POST response lost');
  expect(issue.labels).toContainEqual({ name: 'in-progress' });
  expect(dependent.labels).toContainEqual({ name: 'waiting' });
  c.f.afterWrite();
  expect(deliver()).toMatchObject({ merged: true, closed: true, refreshError: null, promoted: [11] });
  expect(c.f.state().delivery).toMatchObject({ pr: 17, sha: c.head });
  const comments = c.f.comments.get(8)! as { body: string }[];
  expect(comments.filter(comment => parseIssueEvent(comment.body)?.event === 'delivered')).toHaveLength(1);
  expect(comments.at(-1)?.body).toContain(c.actual);
  expect(issue.labels).toEqual([{ name: 'external' }]);
  expect(dependent.labels).toEqual([{ name: 'ready' }]);
  expect(mergeCalls()).toHaveLength(0);
  expect(vi.mocked(child.execFileSync).mock.calls.some(call => call[1]?.[0] === 'issue')).toBe(false);
  expect(verbState.branchExists).toBe(false);
  expect(issue.body).toBe(description);
});
