import { setNativePriority } from '../fixtures/native-fixture.js';
import { editing, template } from '../fixtures/task-edit-fixture.js';
import * as files from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as commandLifecycle from '../../src/cli/command-receipt.js';
import * as githubGraphql from '../../src/github/graphql.js';
import { boardGraphql } from '../fixtures/board-graphql-fixture.js';
import { githubBodySchema } from '../fixtures/input/github-request.js';


it('keeps state transitions distinct and retries an interrupted backlog request with its original state', async () => {
  const s = editing();
  const supervisorArgs = s.args.map((a, i) => i === s.args.indexOf('--role') + 1 ? 'supervisor' : a);
  const run = (state: string) => s.run(['--state', state], supervisorArgs);
  await run('auto');
  s.f.hook((endpoint, patch) => {
    if (patch && endpoint.endsWith('/issues/8')) throw new Error('State PATCH interrupted');
  });
  expect(() => run('backlog')).toThrow('State PATCH interrupted');
  const started = s.f.state().requests.at(-1)!;
  expect(started.command!.finishedAt).toBeNull();
  expect(() => run('auto')).toThrow('repeat the original edit');
  s.f.hook();
  await run('backlog');
  expect(s.f.state().requests.at(-1)!.id).toBe(started.id);
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'backlog' }]);
  await run('auto');
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'ready' }]);
  expect(s.f.state().requests).toHaveLength(3);
});


it('refuses a backlog edit while a different task-edit receipt is unresolved', () => {
  const s = editing();
  const state = s.f.state();
  state.requests.push(commandLifecycle.commandReceipt({ role: 'coordinator', sessionId: 'root' },
    { verb: 'task-edit', issue: 8, pr: null, head: null, alias: 'coordinator', recovery: 'Repeat original auto edit' },
    { requirements: template }, '2026-11-11T14:00:00.000Z'));
  s.f.setState(state);
  expect(() => s.run(['--state', 'backlog'])).toThrow('Task edit is unconfirmed');
  expect(s.f.state().requests).toEqual(state.requests);
  expect(s.f.calls.some(call => call.patch)).toBe(false);
});


it.each([true, false])('edits never-assigned native creation metadata with input=%s', async header => {
  const s = editing();
  clearAssignment(s);
  files.writeFileSync(s.input, header ? template : template.slice(template.indexOf('## ')));
  await s.run(['--format', 'json']);
  expect(s.f.state().assignment).toBeNull();
  expect(JSON.parse(s.output[0]) as unknown).toHaveProperty(['next'], 'Coordinator may assign task #8');
  expect(s.f.issues.get(8)!.body).toContain(template.trim());
});


it('refuses legacy header input without modifying the native task', () => {
  const s = editing();
  files.writeFileSync(s.input, '| Parent | #11 |\n\n' + template);
  const before = s.f.issues.get(8)!.body;
  expect(() => s.run()).toThrow('no header or preamble');
  expect(s.f.issues.get(8)!.body).toBe(before);
});

it('preserves unexpected failures rather than relabeling them as input refusals', () => {
  const s = editing();
  const failure = new TypeError('Internal edit failure');
  s.f.hook(() => { throw failure; });
  expect(() => s.run()).toThrow(failure);
});


it('uses project labels and input limits while editing existing tasks', async () => {
  const s = editing();
  const policy = s.f.config.policy;
  Object.assign(policy, { taskReadyLabel: 'available', taskWaitingLabel: 'dependent', taskBacklogLabel: 'later' });
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  s.f.config.priorities = [{ name: 'urgent', option: 'Urgent' }];
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  await s.run(['--dry-run', '--priority', 'urgent', '--format', 'json']);
  expect(JSON.parse(s.output.at(-1)!) as unknown).toHaveProperty(['labels'], ['ready', 'available']);
  policy.taskInputBytes = 5;
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  expect(() => s.run(['--dry-run'])).toThrow('Task input exceeds 5 bytes');
});


it('accepts canonical label casing on edit readback and reuses a completed case-only retry', async () => {
  const s = editing();
  s.f.config.policy.taskReadyLabel = 'Ready';
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  s.f.afterWrite(() => { for (const label of s.f.issues.get(8)!.labels) label.name = label.name.toLowerCase(); });
  await s.run();
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'ready' }]);
  const requests = s.f.state().requests.length;
  await s.run();
  expect(s.f.state().requests).toHaveLength(requests);
});


it('replaces native Priority, retains unrelated labels and recovers a priority-only retry', async () => {
  const s = editing();
  const task = s.f.issues.get(8)!;
  task.labels = [{ name: 'ready' }, { name: 'custom' }];
  setNativePriority(s.f.native.issues.get(8)!, 'Low');
  const args = s.args.filter((_, i) => ![s.args.indexOf('--input-file'), s.args.indexOf('--input-file') + 1].includes(i));
  const before = task.body;
  expect(() => s.run(['--priority', 'urgent'], args)).toThrow('PRIORITY must be');
  expect(s.f.calls).toHaveLength(0);
  const execute = githubGraphql.githubGraphqlRequest;
  const interrupt = vi.spyOn(githubGraphql, 'githubGraphqlRequest').mockImplementation((query, ...rest) => {
    const result = execute(query, ...rest);
    if (query.includes('mutation') && query.includes('setIssueFieldValue')) throw new Error('Priority publication interrupted');
    return result;
  });
  expect(() => s.run(['--priority', 'medium', '--format', 'json'], args)).toThrow('Priority publication interrupted');
  interrupt.mockRestore();
  await s.run(['--priority', 'medium', '--format', 'json'], args);
  expect(task.labels.map(label => label.name).sort()).toEqual(['custom', 'ready']);
  expect(githubBodySchema.parse(JSON.parse(s.output[0])).body).toBe(before);
  const count = s.f.state().requests.length;
  await s.run(['--priority', 'medium'], args);
  expect(s.f.state().requests).toHaveLength(count);
  await s.run(['--priority', 'low'], args);
  expect(task.labels).toEqual([{ name: 'ready' }, { name: 'custom' }]);
});


it('leaves unrelated label capitalization untouched while completing a native Priority edit', async () => {
  const s = editing();
  const task = s.f.issues.get(8)!;
  task.labels.push({ name: 'Custom' });
  await s.run(['--priority', 'medium']);
  expect(task.labels.map(label => label.name)).toEqual(['Custom', 'ready']);
  expect(s.f.native.issues.get(8)!.issueFieldValues.nodes[0].value).toBe('Medium');
  const requests = s.f.state().requests.length;
  await s.run(['--priority', 'medium']);
  expect(s.f.state().requests).toHaveLength(requests);
});

it('keeps an edit in the same second as trusted READY out of assignment', async () => {
  const s = editing();
  clearAssignment(s);
  s.f.config.githubReadiness!.trustedApprovers = ['maintainer'];
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  const time = '2026-12-07T09:59:58Z';
  let labelTime = time;
  const task = s.f.issues.get(8)!;
  const graphql = githubGraphql.githubGraphqlRequest;
  vi.spyOn(githubGraphql, 'githubGraphqlRequest').mockImplementation((query, ...args) => {
    if (query.includes('pullRequests(first:100')) return boardGraphql([{ ...task, native: s.f.native.issues.get(8) }], [], query);
    if (!query.includes('lastEditedAt')) return graphql(query, ...args);
    return readyHistory(task.body, time, labelTime);
  });
  const assign = () => s.run(['--target-role', 'implementer', '--target-session', 'worker', '--format', 'json'],
    ['task-assign', '--config', s.path, '--role', 'coordinator', '--session', 'root', '--issue', '8']);

  labelTime = '2026-12-07T10:01:59Z';
  await verifyBacklogWarning(s, task);
  labelTime = time;
  const supervisorArgs = s.args.toSpliced(s.args.indexOf('--role') + 1, 1, 'supervisor');
  const handoff = 'Ask a trusted maintainer to reapply ready after the latest issue edit.';
  await s.run(['--dry-run'], supervisorArgs);
  expect(s.output.at(-1)).toContain(`\nnext: ${handoff}\n`);
  expect(task.labels).toEqual([{ name: 'backlog' }]);
  await s.run(['--format', 'json'], supervisorArgs);
  expect(JSON.parse(s.output.at(-1)!)).toMatchObject({
    labels: [], state: { from: 'backlog', to: 'untriaged' }, next: handoff,
  });
  expect(task.labels).toEqual([]);
  await verifyUntriagedGuidance(s);
  expect(() => assign()).toThrow(/ready/i);
  await s.run(['--format', 'json']);
  expect(task.labels).toEqual([]);
  task.labels = [{ name: 'ready' }];
  expect(() => assign()).toThrow('after the latest issue edit');
  await verifyConflictingReady(s, task);
  expect(() => assign()).toThrow(/ready/i);
  await s.run(['--format', 'json']);
  expect(task.labels).toEqual([]);

  const dependencies = s.f.native.issues.get(8)!.blockedBy;
  dependencies.nodes = [s.f.native.issues.get(11)!];
  await s.run(['--format', 'json']);
  const waiting = 'open dependencies. Ask a trusted maintainer to reapply ready after the latest issue edit.';
  expect(task.labels).toEqual([{ name: 'waiting' }]);
  expect(JSON.parse(s.output.at(-1)!)).toMatchObject({
    labels: ['waiting'], state: { to: 'waiting', reason: waiting }, next: waiting,
  });
  expect(() => assign()).toThrow(/waiting|ready|dependenc/i);
  dependencies.nodes = [];

  labelTime = '2026-12-07T10:01:59Z';
  task.labels = [{ name: 'ready' }];
  await s.run(['--format', 'json']);
  expect(JSON.parse(s.output.at(-1)!)).toMatchObject({
    labels: ['ready'], state: { to: 'ready' }, next: 'Coordinator may assign task #8',
  });
  await assign();
});

async function verifyConflictingReady(s: ReturnType<typeof editing>, task: { labels: { name: string }[] }) {
  task.labels.push({ name: 'backlog' });
  const recovery = 'removes backlog and the existing ready, then adds ready again to record fresh approval';
  for (const args of [['task-status', '--issue', '8'], ['board']]) {
    await s.run([], [...args, '--config', s.path]);
    const output = s.output.at(-1)!;
    expect(output).toContain(recovery);
    expect(output).toContain('trusted application of ready is stale');
    expect(output).not.toContain('replaces backlog with ready');
    expect(output).not.toContain('Ask a trusted maintainer to reapply');
    await s.run(['--format', 'json'], [...args, '--config', s.path]);
    const json = s.output.at(-1)!;
    expect(JSON.parse(json) as unknown).toBeDefined();
    expect(json).toContain(recovery);
    expect(json).toContain('trusted application of ready is stale');
    expect(json).not.toContain('replaces backlog with ready');
  }
  task.labels = [];
}

async function verifyUntriagedGuidance(s: ReturnType<typeof editing>) {
  const guidance = 'a trusted approver adds ready on GitHub';
  await s.run([], ['task-status', '--config', s.path, '--issue', '8']);
  expect(s.output.at(-1)).toContain(guidance);
  await s.run([], ['board', '--config', s.path]);
  expect(s.output.at(-1)).toContain(guidance);
}

async function verifyBacklogWarning(s: ReturnType<typeof editing>, task: { labels: { name: string }[] }) {
  const args = s.args.toSpliced(s.args.indexOf('--state') + 1, 1, 'backlog');
  await s.run(['--dry-run', '--format', 'json'], args);
  const preview = JSON.parse(s.output.at(-1)!) as { warning: string };
  expect(preview).toMatchObject({ labels: ['backlog'], state: { to: 'backlog' } });
  expect(preview.warning).toContain('Verified READY approval will be lost.');
  expect(task.labels).toEqual([{ name: 'ready' }]);
  await s.run(['--format', 'json'], args);
  expect(JSON.parse(s.output.at(-1)!)).toHaveProperty('warning', preview.warning);
  expect(task.labels).toEqual([{ name: 'backlog' }]);
}

function clearAssignment(s: ReturnType<typeof editing>) {
  const state = s.f.state();
  state.assignment = null;
  state.binding = null;
  state.progress = null;
  s.f.setState(state);
}

it.each(['stale', 'unavailable'])('warns when backlog removes READY with %s approval evidence', async history => {
  const s = editing();
  s.f.config.githubReadiness!.trustedApprovers = ['maintainer'];
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  const task = s.f.issues.get(8)!;
  const time = '2026-12-07T09:59:58Z';
  const graphql = githubGraphql.githubGraphqlRequest;
  vi.spyOn(githubGraphql, 'githubGraphqlRequest').mockImplementation((query, ...args) => {
    if (!query.includes('lastEditedAt')) return graphql(query, ...args);
    if (history === 'unavailable') throw new Error('Timeline unavailable');
    return readyHistory(task.body, time, time);
  });
  await s.run(['--state', 'backlog', '--dry-run']);
  expect(s.output.at(-1)).toContain('READY approval was not verified.');
  expect(task.labels).toEqual([{ name: 'ready' }]);
});

function readyHistory(body: string, lastEditedAt: string, createdAt: string) {
  return { repository: { issue: { body, state: 'OPEN', lastEditedAt, timelineItems: {
    pageInfo: { hasPreviousPage: false, startCursor: null },
    nodes: [{ __typename: 'LabeledEvent', createdAt, label: { name: 'ready' }, actor: { login: 'maintainer' } }],
  } } } };
}
