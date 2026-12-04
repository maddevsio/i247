import { data, mergeCalls, run, verbState } from '../fixtures/task-verb-fixture.js';
import * as child from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { migrateIssueRecords } from '../../src/publication/github-issue-record-migration.js';
import { issueProtocolState, issueRecordAnchor } from '../../src/publication/github-issue-records.js';
import { GithubTransient } from '../../src/github/github-process.js';
import * as graphql from '../../src/github/github-graphql.js';
import { checkpointRecord, renderCommentRecord } from '../../src/publication/github-comment-record.js';
import { readBodyState } from '../../src/publication/github-body.js';
import { mergeResultCandidate } from '../fixtures/delivery/merge-result.js';
import { bulkLabels, labelSettings } from '../fixtures/pr-label-fixture.js';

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
  const comments = c.f.comments.get(8)! as { body: string }[];
  expect(comments.filter(comment => comment.body.startsWith('Delivered:'))).toHaveLength(1);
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

it('warns about a sibling comment outage and repairs its readiness label on delivery retry', () => {
  const c = candidate();
  Object.assign(c.f.pull, { merged: true, state: 'closed', merge_commit_sha: c.actual });
  c.f.issues.get(8)!.state = 'closed';
  c.f.config.githubReadiness!.stateLabels = labelSettings().stateLabels;
  const dataSet = bulkLabels(1);
  const sibling = dataSet.repository.pullRequests.nodes[0];
  const issue = sibling.closingIssuesReferences.nodes[0];
  const generation = 'a'.repeat(64);
  const body = renderCommentRecord(checkpointRecord(readBodyState(issue.body, issue.url)!, generation), '');
  issue.body = issueRecordAnchor(generation);
  c.f.comments.set(issue.number, [{ id: 1, body, html_url: issue.url + '#issuecomment-1', user: { login: 'blitz-1306' } }]);
  const original = graphql.githubGraphqlRequest;
  vi.spyOn(graphql, 'githubGraphqlRequest').mockImplementation((query, ...args) => {
    if (query.includes('label(name:$label)')) return dataSet;
    if (!query.includes('add20:addLabelsToLabelable')) return original(query, ...args);
    sibling.labels.nodes = [{ id: 'update', name: 'state:needs-update' }, { id: 'bug', name: 'bug' }];
    return {};
  });
  c.f.hook(endpoint => {
    if (endpoint.includes(`/issues/${issue.number}/comments?`)) throw new GithubTransient('Sibling comments unavailable; retry deliver');
  });
  const deliver = () => run('deliver', { pr: 17 }, data.actors.coordinator);
  expect(deliver()).toMatchObject({ merged: true, closed: true, refreshError: { target: 'prs', message: 'Sibling comments unavailable; retry deliver' } });
  expect(sibling.labels.nodes[0].name).toBe('state:ready-to-deliver');
  c.f.hook();
  expect(deliver()).toMatchObject({ refreshError: null });
  expect(sibling.labels.nodes.map(label => label.name)).toEqual(['state:needs-update', 'bug']);
  expect(mergeCalls()).toHaveLength(0);
});
