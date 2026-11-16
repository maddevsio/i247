import { setNativePriority, nativeTaskFixture } from '../fixtures/native-fixture.js';
import { scopedConfigFile } from '../fixtures/fixture.js';
import { writeFileSync } from 'node:fs';
import * as ownerBoardFixture from '../fixtures/board-fixture.js';
import { expect, it } from 'vitest';
import * as ownerBoard from '../../src/board/board.js';
import * as ownerCli from '../../src/cli/cli.js';
import * as ownerOutputBoard from '../../src/board/render-board.js';
import * as ownerGithubFixture from '../fixtures/github-fixture.js';

const fixtureFile = scopedConfigFile();


it('renders live-format findings separately and requires every row to be closed', () => {
  const finding = (number: number, state: string, updated = '2026-11-09T00:00:00Z') => ({
    ...ownerBoardFixture.issue(number), title: 'Finding [race]: Race', labels: [{name: 'finding'}], updated_at: updated,
    body: `**Owner:** supervisor.

| # | Problem | Seen | Fix | Status |
| --- | --- | --- | --- | --- |
| 1 | Race | 11-09 | #1 | ${state} |
`,
  });
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1, null, ownerBoardFixture.body, 'closed'), finding(142, 'closed (verified live)'), {...finding(143, 'verifying'),body:finding(143,'verifying').body.replace('| #1 |','| — |')}, finding(144, 'closed', ownerGithubFixture.bodyTime)];
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example', Date.parse(ownerGithubFixture.bodyTime));
  expect(board.tasks).toEqual([]);
  expect(board.actionable).toEqual([]);
  expect(board.findings.map(row => row.suggestClosing)).toEqual([true, false, false]);
  expect(ownerOutputBoard.renderBoard(board)).toContain('Findings:\n#142 Finding [race]: Race | race | occurrences: 1 | fixes: #1 | suggest closing');
  expect(ownerOutputBoard.renderBoard(board)).toContain('fixes: —');
  expect(board.findings[1].rows[0].state).toBe('verifying');
  expect(ownerBoardFixture.boardState.calls).toHaveLength(2);
});


it('shares the bounded detail observation when two task reports reference one PR', () => {
  const shared = ownerBoardFixture.pull(1);
  ownerBoardFixture.boardState.issues = [1, 2].map(number => {
    const state = ownerBoardFixture.owned(number, 1);
    state.progress!.evidence = [shared.html_url];
    return ownerBoardFixture.issue(number, state);
  });
  ownerBoardFixture.boardState.pulls = [shared];
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks.map(task => task.pr?.number)).toEqual([101, 101]);
  expect(ownerBoardFixture.boardState.calls).toHaveLength(3);
});


it('orders ready tasks by configured priority, dependency readiness and age in board and coordinator briefing', () => {
  const labeled = (number: number, labels: string[], text = ownerBoardFixture.body) => ({ ...ownerBoardFixture.issue(number, null, text), labels: labels.map(name => ({ name })) });
  ownerBoardFixture.boardState.issues = [labeled(1, ['ready']), labeled(2, ['ready', 'priority:low']), labeled(3, ['ready', 'priority:high'], ownerBoardFixture.header('#99')),
    labeled(4, ['ready', 'Priority:High']), labeled(5, ['ready', 'PRIORITY:HIGH']), labeled(6, ['ready', 'priority:alien']), labeled(7, ['backlog', 'priority:high'])];
  for (const number of [3, 4, 5, 7]) setNativePriority(ownerBoardFixture.native(number), 'High');
  setNativePriority(ownerBoardFixture.native(2), 'Low');
  ownerBoardFixture.native(3).blockedBy.nodes = [nativeTaskFixture(99)];
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks.map(task => task.issue)).toEqual([4, 5, 7, 3, 2, 1, 6]);
  expect(board.tasks.map(task => task.priority)).toEqual(['high', 'high', 'high', 'high', 'low', 'unprioritized', 'unprioritized']);
  expect(ownerOutputBoard.renderBoard(board)).toContain('priority: unprioritized');
  ownerBoardFixture.boardState.config.projects.example.priorities = ['low', 'high'];
  expect(ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example').tasks[0].issue).toBe(2);
  for (const format of ['json', 'text']) {
    const output: string[] = [];
    ownerCli.runCli(['briefing', '--config', fixtureFile.path, '--project', 'example', '--role', 'coordinator', '--format', format, ...(format === 'text' ? ['--section', 'all'] : [])], value => output.push(value));
    if (format === 'json') expect(JSON.parse(output[0]).board.tasks.map((task: { issue: number }) => task.issue)).toEqual([4, 5, 7, 3, 2, 1, 6]);
    else expect(output[0]).toContain(ownerOutputBoard.renderBoard(board));
  }
});


it('shows rank order and the priority delivery gate first in board and coordinator briefing', () => {
  ownerBoardFixture.boardState.config.projects.example.priorities = [{ name: 'critical', rank: 100, blocksOtherDeliveries: true }, { name: 'custom', option: 'Custom', rank: 90 }, { name: 'high', rank: 80 }];
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1, ownerBoardFixture.owned(1, 1)), { ...ownerBoardFixture.issue(3), labels: [{ name: 'priority:critical' }] }, { ...ownerBoardFixture.issue(2), labels: [{ name: 'priority:custom' }] }];
  setNativePriority(ownerBoardFixture.native(3), 'Urgent'); setNativePriority(ownerBoardFixture.native(2), 'Custom');
  ownerBoardFixture.boardState.pulls = [ownerBoardFixture.pull(1)];
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks.map(task => task.issue)).toEqual([3, 2, 1]);
  expect(board.tasks[2].next.action).toContain('Delivery blocked by priority: #3');
  expect(board.tasks[2].readiness!.blockers[0].criterion).toBe('Priority delivery gate');
  const output: string[] = [];
  writeFileSync(fixtureFile.path, JSON.stringify(ownerBoardFixture.boardState.config));
  ownerCli.runCli(['briefing', '--config', fixtureFile.path, '--project', 'example', '--role', 'coordinator', '--section', 'all'], text => output.push(text));
  expect(output[0]).toContain('Delivery blocked by priority: #3');
});


it('ignores stale priority and blocked labels before and after cleanup', () => {
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1), ownerBoardFixture.issue(2), ownerBoardFixture.issue(3)].map((row, index) => ({ ...row, labels: ['ready', ...[['priority:high', 'priority:low', 'blocked'], ['priority:low'], []][index]].map(name => ({ name })) }));
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks.map(task => task.issue)).toEqual([1, 2, 3]);
  expect(board.tasks.map(task => task.priority)).toEqual(['unprioritized', 'unprioritized', 'unprioritized']);
  expect(board.actionable.map(task => task.issue)).toEqual([1, 2, 3]);
  ownerBoardFixture.boardState.issues = ownerBoardFixture.boardState.issues.map(issue => ({ ...issue, labels: [{ name: 'ready' }] }));
  const cleaned = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(cleaned.tasks).toEqual(board.tasks.map(task => ({ ...task, labels: ['ready'] })));
  expect(cleaned.actionable.map(task => task.issue)).toEqual(board.actionable.map(task => task.issue));
});
