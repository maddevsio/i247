import { setNativePriority } from '../fixtures/native-fixture.js';
import * as ownerBoardFixture from '../fixtures/board-fixture.js';
import { expect, it } from 'vitest';
import * as files from 'node:fs';
import { projectBoard } from '../../src/board/board.js';
import { renderBoard } from '../../src/board/render-board.js';
import { runCli } from '../../src/cli/cli.js';
import * as taskProjection from '../../src/task/task-status.js';
import * as taskOutput from '../../src/task/render-task-status.js';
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
  expect(board.tasks[0].next).toMatchObject({ actor: 'implementer-1', action: expect.stringContaining(message) });
  expect(board.tasks[0].next.action).not.toContain('Run guarded deliver');
  expect(renderBoard(board)).toContain(message);
  expect(board.tasks[0].readiness?.wait).toContain(message);
  expect(ownerBoardFixture.boardState.calls).toHaveLength(3);
});



it.each([['available', 'available'], ['Ready', 'Ready'], ['Ready', 'ready']])('orders board and coordinator briefing by priority for configured %s and native %s labels', (configured, native) => {
  ownerBoardFixture.boardState.config.projects.example.policy.taskReadyLabel = configured;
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
      runCli(['briefing', '--config', file.path, '--project', 'example', '--role', 'coordinator', '--format', format, ...(format === 'text' ? ['--section', 'all'] : [])], value => output.push(value));
      if (format === 'json') {
        const briefing = JSON.parse(output[0]);
        expect(briefing.board.tasks.map((task: { issue: number }) => task.issue)).toEqual([2, 1]);
        expect(briefing.board.actionable.map((task: { issue: number }) => task.issue)).toEqual([2, 1]);
      } else expect(output[0]).toContain(renderBoard(board));
    }
  } finally { file.remove(); }
});


it.each([
  ['plain text', 'plain text', ['ready'], 'not a factory task: Expected section 1'],
  ['legacy header', '| Parent | — |\n\n' + ownerBoardFixture.body, ['ready'], 'no header or preamble'],
  ['missing native type', ownerBoardFixture.body, ['ready'], 'native issue type missing'],
  ['missing section', ownerBoardFixture.body.replace('## In scope', '## Other'), ['ready'], 'not a factory task: Expected section 2'],
  ['unlabelled', ownerBoardFixture.body, [], 'triage: label ready or backlog'],
  ['backlog', ownerBoardFixture.body, ['backlog'], 'backlog — supervisor moves to ready'],
  ['waiting', ownerBoardFixture.body, ['waiting'], 'waiting blocks assignment'],
] as const)('gives matching board and task-status admission for %s', (_shape, source, labels, expected) => {
  const row = { ...ownerBoardFixture.issue(1, null, source), labels: labels.map(name => ({ name })) };
  if (_shape === 'missing native type') row.native.issueType = null;
  ownerBoardFixture.boardState.issues = [row];
  const board = projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks[0].next.action).toContain(expected);
  expect(board.tasks[0].actionable).toBe(false);
  expect(board.actionable).toEqual([]);
  const settings = { ...ownerBoardFixture.boardState.config.projects.example.githubReadiness!, policy: ownerBoardFixture.boardState.config.projects.example.policy };
  const status = taskProjection.projectTaskStatus(settings, 1, Date.parse(ownerGithubFixture.bodyTime));
  expect(status.advisory.admission.state).toBe('no');
  expect(status.reason).toContain(expected);
  if (status.advisory.admission.reason === 'invalid_factory_task') {
    expect(board.tasks[0].next.action).toContain(status.next);
    expect(board.tasks[0].next.action).toContain('--issue 1 --type <native-type> --priority <configured-priority> --state auto');
  } else expect(status.next).toBe(board.tasks[0].next.action);
  expect(taskOutput.renderTask(status, { project: 'example', config: 'config/i247.yaml' })).toContain(expected);
  expect(renderBoard(board)).toContain(expected);
});
