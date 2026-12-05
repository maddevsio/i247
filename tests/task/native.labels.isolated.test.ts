import { z } from 'zod';
import { expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { labelsFixture } from '../fixtures/task-fields/labels-fixture.js';
import * as dependencies from '../../src/task/task-dependencies.js';
import * as contracts from '../../src/pr/pr-observation.js';

const statusCommands = z.object({ commands: z.array(z.object({ exit: z.int() })) });

it('creates and edits a task with labels, lists it by rank and waits for dependency closure', () => {
  const f = labelsFixture();
  for (let number = 0; number < 100; number++) f.labels.add(`custom-${number}`);
  for (const label of ['Ready', 'type:Task', 'type:Feature', 'priority:low', 'priority:high']) f.labels.add(label);
  f.add(1);
  const values = { config: f.path, role: 'coordinator', session: 'labels-thread', title: 'Labels task', state: 'auto', priority: 'low', text: f.source, depends: '#1', format: 'json' };
  const created = f.command('task-new', values);
  expect(created).toHaveProperty('label', 'waiting');
  expect(f.issues.get(90)!.labels.map(label => label.name).sort()).toEqual(['priority:low', 'type:Task', 'waiting']);
  const settings = contracts.readinessForIssue({ ...f.project.githubReadiness!, installation: f.config, tasks: f.project.tasks, priorities: f.project.priorities, policy: f.project.policy }, 1);
  expect(() => dependencies.readyTask(settings, 90)).toThrow('Open native dependencies');
  const beforeRefusal = f.calls.length;
  expect(() => f.command('task-ready', { issue: '90', role: 'coordinator', session: 'labels-thread' })).toThrow('Open native dependencies');
  expect(f.calls.slice(beforeRefusal).filter(call => call.endpoint !== 'graphql' ? call.method !== 'GET' : String(call.input.query).startsWith('mutation'))).toEqual([]);
  let board = f.command('board');
  expect(board).toMatchObject({ tasks: [{ issue: 1 }, { issue: 90 }] });
  expect(board).toHaveProperty('tasks.1.next.action', expect.stringContaining('waiting blocks assignment'));
  const nativeQueries = f.calls.filter(call => call.endpoint === 'graphql');
  expect(nativeQueries.length).toBeGreaterThan(0);
  f.issues.get(1)!.state = 'closed';
  expect(dependencies.readyDependents(settings)).toMatchObject({ promoted: [90], deferred: [], discoveryError: null });
  expect(f.issues.get(90)!.labels.some(label => label.name === 'waiting')).toBe(false);
  const edit = { config: f.path, role: 'coordinator', session: 'labels-thread', issue: '90', state: 'auto', priority: 'high', type: 'Feature', depends: '—' };
  f.command('task-edit', edit);
  expect(f.issues.get(90)!.labels.map(label => label.name).sort()).toEqual(['priority:high', 'ready', 'type:Feature']);
  const status = f.command('task-status', { issue: '90' });
  expect(statusCommands.parse(status).commands.every(receipt => receipt.exit === 0)).toBe(true);
  board = f.command('board');
  expect(board).toHaveProperty('tasks.0.priority', 'high');
  expect(status).toHaveProperty('native.type.name', 'Feature');
  expect(status).toHaveProperty('dependencies.items', []);
  const createdLabels = f.calls.filter(call => call.endpoint === `repos/${f.repository}/labels` && call.method === 'POST');
  expect(createdLabels.map(call => call.input)).toEqual([{ name: 'waiting', color: 'ededed' }]);
});

it('refuses task creation if paginated label lookup fails after returning a page', () => {
  const f = labelsFixture();
  f.controls.before = endpoint => {
    if (endpoint.includes('/labels?')) {
      throw Object.assign(new Error('Label page unavailable'), { stdout: 'HTTP/2.0 200 OK\n\r\n{"name":"custom"}\n' });
    }
    return undefined;
  };
  const values = { role: 'coordinator', session: 'labels-thread', title: 'Labels task', state: 'auto', priority: 'low', text: f.source };
  expect(() => f.command('task-new', values)).toThrow('Label page unavailable');
  expect(f.calls.filter(call => call.method !== 'GET')).toEqual([]);
});

it('creates a backlog task, preserves unrelated labels and existing metadata on edits', () => {
  const f = labelsFixture();
  f.configure(['Chore'], [{ name: 'later', rank: 1 }, { name: 'soon', rank: 100 }]);
  const values = { config: f.path, role: 'coordinator', session: 'labels-thread', title: 'Chore', state: 'backlog', type: 'Chore', text: f.source };
  f.command('task-new', values);
  const issue = f.issues.get(90)!;
  expect(issue.labels.map(label => label.name).sort()).toEqual(['backlog', 'type:Chore']);
  issue.labels.push({ name: 'unrelated' });
  const edit = { config: f.path, role: 'coordinator', session: 'labels-thread', issue: '90', state: 'auto', priority: 'soon' };
  expect(() => dependencies.readyTask(contracts.readinessForIssue(f.project.githubReadiness!, 90), 90)).toThrow('Only supervisor');
  f.config.roles.coordinator.permissions.push('task.backlog');
  writeFileSync(f.path, JSON.stringify(f.config));
  f.command('task-edit', edit);
  expect(issue.labels.map(label => label.name).sort()).toEqual(['priority:soon', 'ready', 'type:Chore', 'unrelated']);
  f.add(5, ['type:Chore', 'priority:later', 'ready']);
  f.add(6, ['type:Chore', 'priority:soon', 'ready']);
  const board = f.command('board');
  expect(board).toMatchObject({ tasks: [{ issue: 6, priority: 'soon' }, { issue: 90 }, { issue: 5 }] });
});
