import { labelsFixture } from '../fixtures/task-fields/labels-fixture.js';
import { expect, it } from 'vitest';
import { projectBoard } from '../../src/board/board.js';
import { renderBoard } from '../../src/board/render-board.js';
import { labelsInventory, labelsReadIssue, labelsRelations } from '../../src/task-fields/labels-read.js';

it('reads unmanaged and empty bodies without inventing task types or relations, and excludes PRs', () => {
  const f = labelsFixture();
  const issue = f.add(1, []);
  Object.assign(issue, { body: null });
  f.add(2).pull_request = {};
  expect(labelsInventory(f.repository).map(issue => issue.number)).toEqual([1]);
  const observed = labelsReadIssue(f.repository, 1);
  expect(observed.issueType).toBeNull();
  expect(observed.blockedBy.nodes).toEqual([]);
  expect(() => labelsReadIssue(f.repository, 2)).toThrow('pull request');
  expect(labelsRelations('', issue.html_url)).toEqual({ parent: null, blockedBy: [] });
});

it.each([['type:'], ['type:Task', 'type:Bug'], ['priority:'], ['priority:low', 'priority:high']])('refuses ambiguous managed labels: %j', (...names) => {
  const f = labelsFixture(); f.add(1, names);
  expect(() => labelsReadIssue(f.repository, 1)).toThrow('Ambiguous or empty');
});

it.each(['identity', 'pull request'])('refuses a dependency whose %s changed', mode => {
  const f = labelsFixture();
  const issue = f.add(1);
  f.add(2);
  const peer = labelsReadIssue(f.repository, 2);
  const state = f.read(issue.html_url, issue.body)!;
  state.taskFields = { blockedBy: [peer] };
  f.seed(state, issue.body);
  if (mode === 'identity') f.issues.get(2)!.node_id = 'replaced';
  else f.issues.get(2)!.pull_request = {};
  expect(() => labelsReadIssue(f.repository, 1, { installation: f.config })).toThrow('identity changed');
  const partial = labelsReadIssue(f.repository, 1, { installation: f.config }, true);
  expect(partial.blockedBy.nodes).toEqual([]);
  expect(partial.blockedBy.pageInfo.hasNextPage).toBe(true);
});

it('explains conflicting labels, missing READY, and trusted recovery without querying approval history', () => {
  const f = labelsFixture();
  f.configure(['Chore', 'Bug'], f.project.priorities);
  f.project.policy.taskBacklogLabel = 'parked';
  f.project.policy.taskReadyLabel = 'approved';
  f.project.githubReadiness!.trustedApprovers = ['maintainer-a'];
  f.add(42, ['parked', 'type:Chore', 'type:Bug'], false);
  const board = projectBoard(f.project, f.project.id);
  const blockers = board.tasks[0].facts.admissionBlockers;
  expect(blockers.map(blocker => blocker.reason)).toEqual(['invalid_factory_task', 'state_label_blocks_assignment']);
  expect(renderBoard(board)).toContain('Found type:Chore, type:Bug.');
  expect(renderBoard(board)).toContain('parked blocks assignment. approved is absent.');
  expect(renderBoard(board)).toContain('a trusted approver replaces parked with approved on GitHub');
  expect(board.actionable).toEqual([]);
  expect(f.calls.some(call => String(call.input.query).includes('lastEditedAt'))).toBe(false);
  expect(f.calls.every(call => call.method === 'GET' || call.endpoint === 'graphql')).toBe(true);
});

it('names the configured type label when an unmanaged labels task is missing its type', () => {
  const f = labelsFixture();
  f.configure(['Chore'], f.project.priorities);
  f.add(42, ['ready'], false);
  const board = projectBoard(f.project, f.project.id);
  expect(renderBoard(board)).toContain('Task type label is missing. Set exactly one configured type label: type:Chore.');
  expect(board.actionable).toEqual([]);
});
