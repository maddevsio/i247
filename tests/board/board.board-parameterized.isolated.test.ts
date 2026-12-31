import { setNativePriority } from '../fixtures/native-fixture.js';
import * as ownerBoardFixture from '../fixtures/board-fixture.js';
import { expect, it, vi } from 'vitest';
import * as files from 'node:fs';
import { projectBoard } from '../../src/board/board.js';
import { renderBoard } from '../../src/board/render-board.js';
import { runCli } from '../../src/cli/cli.js';
import * as taskProjection from '../../src/task/status.js';
import * as taskOutput from '../../src/task/render-task-status.js';
import * as githubGraphql from '../../src/github/graphql.js';
import * as ownerFixture from '../fixtures/fixture.js';
import * as ownerGithubFixture from '../fixtures/github-fixture.js';



it.each([
  [false, 'dirty', '⚠ conflicts with main'],
  [true, 'behind', 'behind main'],
  [null, 'unknown', 'mergeability unknown'],
] as const)('routes fully approved PR mergeability %s/%s to its implementer', (mergeable, mergeable_state, message) => {
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1, ownerBoardFixture.owned(1, 3))];
  ownerBoardFixture.boardState.pulls = [{ ...ownerBoardFixture.pull(1), mergeable, mergeable_state }];
  const board = projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks[0].next.actor).toBe('implementer-1');
  expect(board.tasks[0].next.action).toContain(message);
  expect(board.tasks[0].next.action).not.toContain('Run guarded deliver');
  expect(renderBoard(board)).toContain(message);
  expect(board.tasks[0].readiness?.wait).toContain(message);
  expect(ownerBoardFixture.boardState.calls).toHaveLength(3);
});



it.each([['available', 'available'], ['Ready', 'Ready'], ['Ready', 'ready']])('orders board and coordinator briefing by priority for configured %s and native %s labels', async (configured, native) => {
  ownerBoardFixture.boardState.config.policy.taskReadyLabel = configured;
  ownerBoardFixture.boardState.issues = [1, 2].map(number => ({ ...ownerBoardFixture.issue(number), labels: [{ name: native }, { name: `priority:${number === 1 ? 'low' : 'high'}` }] }));
  setNativePriority(ownerBoardFixture.native(1), 'Low'); setNativePriority(ownerBoardFixture.native(2), 'High');
  const board = projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks.map(task => task.issue)).toEqual([2, 1]);
  expect(board.actionable.map(task => task.issue)).toEqual([2, 1]);
  const file = ownerFixture.fixtureConfigFile();
  try {
    files.writeFileSync(file.path, JSON.stringify(ownerBoardFixture.boardState.config));
    for (const format of ['json', 'text']) {
      const output: string[] = [];
      await runCli(['briefing', '--config', file.path, '--role', 'coordinator', '--format', format, ...(format === 'text' ? ['--section', 'all'] : [])], value => output.push(value));
      if (format === 'json') {
        const orderedIssues = [{ issue: 2 }, { issue: 1 }];
        expect(JSON.parse(output[0])).toMatchObject({ board: { tasks: orderedIssues, actionable: orderedIssues } });
      } else expect(output[0]).toContain(renderBoard(board));
    }
  } finally { file.remove(); }
});


it.each([
  ['plain text', 'plain text', ['ready'], 'not a factory task: Expected section 1'],
  ['legacy header', '| Parent | — |\n\n' + ownerBoardFixture.body, ['ready'], 'no header or preamble'],
  ['missing native type', ownerBoardFixture.body, ['ready'], 'native issue type missing'],
  ['missing section', ownerBoardFixture.body.replace('## In scope', '## Other'), ['ready'], 'not a factory task: Expected section 2'],
  ['unlabelled', ownerBoardFixture.body, [], 'ready is absent'],
  ['backlog', ownerBoardFixture.body, ['backlog'], 'backlog blocks assignment'],
  ['waiting', ownerBoardFixture.body, ['waiting'], 'waiting blocks assignment'],
] as const)('gives matching board and task-status admission for %s', (_shape, source, labels, expected) => {
  const row = { ...ownerBoardFixture.issue(1, null, source), labels: labels.map(name => ({ name })) };
  if (_shape === 'missing native type') row.native.issueType = null;
  ownerBoardFixture.boardState.issues = [row];
  const board = projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks[0].next.action).toContain(expected);
  expect(board.tasks[0].actionable).toBe(false);
  expect(board.actionable).toEqual([]);
  const settings = { ...ownerBoardFixture.boardState.config.githubReadiness!, policy: ownerBoardFixture.boardState.config.policy };
  const status = ownerBoardFixture.boardState.storage.run(() => taskProjection.projectTaskStatus(settings, 1, Date.parse(ownerGithubFixture.bodyTime)));
  expect(status.advisory.admission.state).toBe('no');
  expect(status.reason).toContain(expected);
  expect(status.next).toBe(board.tasks[0].next.action);
  expect(board.tasks[0].facts.admissionBlockers).toEqual(status.admissionBlockers);
  expect(taskOutput.renderTask(status, { project: 'example', config: 'i247.yaml' })).toContain(expected);
  expect(renderBoard(board)).toContain(expected);
});

it('reports body, type, and conflicting state blockers in the same read', () => {
  const fixture = ownerBoardFixture.boardState;
  const row = { ...ownerBoardFixture.issue(1, null, 'plain text'), labels: [{ name: 'backlog' }, { name: 'waiting' }] };
  row.native.issueType = null;
  fixture.issues = [row];
  const board = projectBoard(fixture.config, 'example');
  const blockers = board.tasks[0].facts.admissionBlockers;
  expect(blockers.map(blocker => blocker.reason)).toEqual(['invalid_factory_task', 'invalid_factory_task', 'state_label_blocks_assignment']);
  expect(renderBoard(board)).toContain('backlog blocks assignment. waiting blocks assignment. ready is absent.');
  expect(board.actionable).toEqual([]);
});

it.each([
  ['factory-bot', null, 'no', 'untrusted GitHub user factory-bot'],
  ['maintainer-a', ownerGithubFixture.bodyTime, 'no', 'after the latest issue edit'],
  [null, null, 'unknown', 'Retry observation'],
  ['', null, 'unknown', 'could not confirm'],
  ['maintainer-a', null, 'yes', null],
] as const)('uses the same READY evidence for status and board (%s, %s)', (login, lastEditedAt, state, detail) => {
  const fixture = ownerBoardFixture.boardState;
  const row = ownerBoardFixture.issue(1);
  fixture.issues = [row];
  fixture.config.githubReadiness!.trustedApprovers = ['maintainer-a'];
  const read = githubGraphql.githubGraphqlRequest;
  let historyReads = 0;
  const mock = vi.spyOn(githubGraphql, 'githubGraphqlRequest').mockImplementation((query, ...options) => {
    if (!query.includes('lastEditedAt')) return read(query, ...options);
    historyReads++;
    if (login === null) throw new Error('Timeline unavailable');
    return { repository: { issue: { body: row.body, state: 'OPEN', lastEditedAt, timelineItems: {
      nodes: login ? [{ __typename: 'LabeledEvent', createdAt: ownerGithubFixture.bodyTime, label: { name: 'ready' }, actor: { login } }] : [],
      pageInfo: { hasPreviousPage: false, startCursor: null },
    } } } };
  });
  try {
    const board = projectBoard(fixture.config, 'example');
    expect(historyReads).toBe(1);
    const settings = { ...fixture.config.githubReadiness!, policy: fixture.config.policy };
    const status = fixture.storage.run(() => taskProjection.projectTaskStatus(settings, 1));
    expect(historyReads).toBe(2);
    expect(status.advisory.admission.state).toBe(state);
    expect(board.tasks[0].actionable).toBe(state === 'yes');
    expect(board.tasks[0].facts.admissionBlockers).toEqual(status.admissionBlockers);
    if (detail) expect(renderBoard(board)).toContain(detail);
  } finally {
    mock.mockRestore();
  }
});

it('directs invalid READY requirements to the task editor without querying approval history', () => {
  const fixture = ownerBoardFixture.boardState;
  fixture.issues = [ownerBoardFixture.issue(1, null, '')];
  fixture.config.githubReadiness!.trustedApprovers = ['maintainer-a'];
  const history = vi.spyOn(githubGraphql, 'githubGraphqlRequest');
  try {
    const board = projectBoard(fixture.config, 'example');
    const settings = { ...fixture.config.githubReadiness!, policy: fixture.config.policy };
    const status = fixture.storage.run(() => taskProjection.projectTaskStatus(settings, 1));
    const recovery = 'Repair the issue requirements before seeking READY approval.';
    expect(board.tasks[0].facts.admissionBlockers).toEqual(status.admissionBlockers);
    expect(status.admissionBlockers).toContainEqual({ reason: 'ready_approval_required', actor: 'Task editor', state: 'no', next: 'The issue has no valid requirements snapshot. ' + recovery });
    expect(renderBoard(board)).toContain(recovery);
    expect(taskOutput.renderTask(status, { project: 'example', config: 'x' })).toContain(recovery);
    expect(history.mock.calls.some(([query]) => query.includes('lastEditedAt'))).toBe(false);
    expect(board.actionable).toEqual([]);
  } finally {
    history.mockRestore();
  }
});

it('preserves the assigned row state refusal from task-status without adding intake diagnostics', () => {
  const fixture = ownerBoardFixture.boardState;
  const row = ownerBoardFixture.issue(1, ownerBoardFixture.owned(1));
  row.labels = [{ name: 'backlog' }, { name: 'ready' }];
  fixture.issues = [row];
  const board = projectBoard(fixture.config, 'example');
  const settings = { ...fixture.config.githubReadiness!, policy: fixture.config.policy };
  const status = fixture.storage.run(() => taskProjection.projectTaskStatus(settings, 1));
  expect(status.advisory.admission.reason).toBe('state_label_blocks_assignment');
  expect(status.admissionBlockers).toEqual([]);
  expect(board.tasks[0].next.action).toBe(status.advisory.admission.next);
  expect(board.tasks[0].actionable).toBe(false);
});
