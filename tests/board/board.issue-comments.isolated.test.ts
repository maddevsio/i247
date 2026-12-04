import { boardState, body, issue, owned, pull } from '../fixtures/board-fixture.js';
import { execFileSync } from 'node:child_process';
import { actors } from '../fixtures/fixture.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import { updateGithubTask } from '../../src/task/github-update.js';
import { expect, it, vi } from 'vitest';
import { projectBoard } from '../../src/board/board.js';
import { issueInstallation } from '../fixtures/github-update/issue-installation.js';
import { flowFacts } from '../../src/sensors/flow.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { english } from '../../src/config/task-headings.js';

it('uses installation ownership and exact candidate in task status, board and flow', () => {
  const state = owned(8, 3);
  boardState.config.priorities = ['critical', 'high', 'medium', 'low'];
  const row = issue(8, null, body);
  const installation = issueInstallation(boardState.config);
  installation.seed(state, body);
  boardState.config.tasks.maxActive = 1;
  boardState.issues.push(row);
  boardState.pulls.push(pull(8));
  const now = Date.parse('2026-11-12T00:00:00Z');
  const board = installation.run(() => projectBoard(boardState.config, 'example', now));
  const task = installation.run(() => projectTaskStatus(boardState.config.githubReadiness!, 8, now));
  expect(board.tasks[0]).toMatchObject({ owner: task.owner, assignment: task.assignment, source: 'installation',
    pr: { number: task.candidatePr, head: task.candidate } });
  expect(flowFacts(boardState.config, board, now).freeSlots).toBe(0);
  boardState.config.githubReadiness!.taskSections = english.sections;
  row.body = '## Problem / goal\n\nThe description is missing required sections.';
  expect(installation.run(() => projectBoard(boardState.config, 'example', now)).tasks[0]).toMatchObject({
    owner: task.owner, source: 'installation', facts: { requirementsCurrent: false },
  });
});

it('keeps pre-switch #1004 and #1005 ownership unknown and refuses reassignment with only native in-progress labels', () => {
  const { config, storage } = boardState;
  expect(vi.isMockFunction(execFileSync)).toBe(true);
  config.priorities = ['critical', 'high', 'medium', 'low'];
  config.tasks.maxActive = 3;
  const legacy = '<!-- project-24-7:issue-records:v1 ' + 'a'.repeat(64) + ' -->\n' + body;
  config.githubReadiness!.issueStateLabels = { 'in-progress': { name: 'in-progress', color: 'ededed' } };
  config.policy.taskReadyLabel = 'i247:ready';
  boardState.issues = [1004, 1005].map(number => ({ ...issue(number, null, legacy), labels: [{ name: 'in-progress' }, { name: 'i247:ready' }] }));
  const head = '007a5580365b41a83938532cb06c878f54b1d805';
  boardState.pulls = [{ ...pull(1004), number: 1015, html_url: 'https://github.com/maddevsio/i247/pull/1015', head: { sha: head, ref: 'docs' } }];
  boardState.comments = [{ id: 1, body: '<!-- project-24-7:issue-record:v1 YQ== -->', user: { login: config.githubReadiness!.bodyWriter } }];
  const board = projectBoard(config, config.id);
  expect(flowFacts(config, board).freeSlots).toBeNull();
  expect(board.tasks.map(task => [task.issue, task.pr?.number ?? null])).toEqual([[1004, 1015], [1005, null]]);
  for (const task of board.tasks) {
    expect(storage.read(task.facts.url, legacy)).toBeNull();
    expect(task).toMatchObject({ owner: 'Unknown', assignment: null, actionable: false });
    const status = storage.run(() => projectTaskStatus(config.githubReadiness!, task.issue));
    expect(status).toMatchObject({ owner: 'Unknown', assignment: null, requirementsCurrent: false, advisory: { admission: { state: 'no', reason: 'ownership_unavailable' } } });
    expect(status.candidatePr).toBeUndefined();
    expect(() => runTaskVerb(config, actors.implementer, { projectId: config.id, issue: task.issue, command: 'task-start' })).toThrow('Current owned assignment required');
    expect(() => updateGithubTask(config, actors.coordinator, { projectId: config.id, issue: task.issue,
      requestId: 'no-takeover', expectedVersion: 0, action: 'assign', targetId: 'new-owner', targetOwner: 'another-worker',
      targetRole: 'implementer', targetSession: 'another-session', targetReference: 't3-thread://v2/fixture/other', scope: ['TASK-IMPL'] }))
      .toThrow('supervisor reconciles existing ownership');
  }
  expect(boardState.calls.some(endpoint => endpoint.includes('/comments'))).toBe(false);
});
