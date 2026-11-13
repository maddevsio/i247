import { editing, template } from './task-edit-fixture.js';
import * as files from 'node:fs';
import { expect, it } from 'vitest';
import * as commandLifecycle from '../src/command-receipt.js';


it('keeps state transitions distinct and retries an interrupted backlog request with its original state', () => {
  const s = editing();
  const supervisorArgs = s.args.map((a, i) => i === s.args.indexOf('--role') + 1 ? 'supervisor' : a);
  const run = (state: string) => s.run(['--state', state], supervisorArgs);
  run('auto');
  let writes = 0;
  s.f.hook((endpoint, patch) => {
    if (patch && endpoint.endsWith('/issues/8') && ++writes === 2) throw new Error('State PATCH interrupted');
  });
  expect(() => run('backlog')).toThrow('State PATCH interrupted');
  const started = s.f.state().requests.at(-1)!;
  expect(started.command!.recovery).toContain("--state 'backlog'");
  s.f.hook();
  run('backlog');
  expect(s.f.state().requests.at(-1)!.id).toBe(started.id);
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'backlog' }]);
  run('auto');
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'ready' }]);
  expect(s.f.state().requests).toHaveLength(3);
});


it('does not reuse a legacy auto receipt for an explicit backlog edit', () => {
  const s = editing();
  const state = s.f.state();
  state.requests.push(commandLifecycle.commandReceipt({ role: 'coordinator', sessionId: 'root' },
    { verb: 'task-edit', issue: 8, pr: null, head: null, alias: 'coordinator', recovery: 'Repeat original auto edit' },
    { requirements: template }, '2026-11-11T14:00:00.000Z'));
  s.f.setState(state);
  s.run(['--state', 'backlog']);
  expect(s.f.state().requests).toHaveLength(2);
  expect(s.f.state().requests[0].command!.finishedAt).toBeNull();
  expect(s.f.state().requests[1].command!.exit).toBe(0);
});


it.each([true, false])('edits never-assigned creation metadata with header=%s and preserves references', header => {
  const s = editing();
  const state = s.f.state();
  state.assignment = null;
  state.binding = null;
  state.progress = null;
  s.f.setState(state);
  files.writeFileSync(s.input, header ? template : template.slice(template.indexOf('## ')));
  s.run(['--format', 'json']);
  expect(s.f.state().assignment).toBeNull();
  expect(JSON.parse(s.output[0]).next).toBe('Coordinator may assign task #8');
  expect(s.f.issues.get(8)!.body).toContain(template);
});


it('refuses a mismatching input header and missing existing header without writes', () => {
  const s = editing();
  files.writeFileSync(s.input, template.replace('| Parent | — |', '| Parent | #11 |'));
  expect(() => s.run()).toThrow('must match');
  s.f.issues.get(8)!.body = s.f.issues.get(8)!.body.replace(template.replace('New requirements.', 'Original requirements.'), template.slice(template.indexOf('## ')));
  const before = s.f.issues.get(8)!.body;
  expect(() => s.run()).toThrow('lacks header');
  expect(s.f.issues.get(8)!.body).toBe(before);
});


it('preserves unexpected failures rather than relabeling them as input refusals', () => {
  const s = editing();
  const failure = new TypeError('Internal edit failure');
  s.f.hook(() => { throw failure; });
  expect(() => s.run()).toThrow(failure);
});


it('uses project labels and input limits while editing existing tasks', () => {
  const s = editing();
  const policy = s.f.config.projects.example.policy;
  Object.assign(policy, { taskReadyLabel: 'available', taskWaitingLabel: 'dependent', taskBacklogLabel: 'later' });
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  s.f.config.projects.example.priorities = ['urgent'];
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  s.run(['--dry-run', '--priority', 'urgent', '--format', 'json']);
  expect(JSON.parse(s.output.at(-1)!).labels).toEqual(['ready', 'available', 'priority:urgent']);
  policy.taskInputBytes = 5;
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  expect(() => s.run(['--dry-run'])).toThrow('Task input exceeds 5 bytes');
});


it('accepts canonical label casing on edit readback and reuses a completed case-only retry', () => {
  const s = editing();
  s.f.config.projects.example.policy.taskReadyLabel = 'Ready';
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  s.f.afterWrite(() => { for (const label of s.f.issues.get(8)!.labels) label.name = label.name.toLowerCase(); });
  s.run();
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'ready' }]);
  const requests = s.f.state().requests.length;
  s.run();
  expect(s.f.state().requests).toHaveLength(requests);
});


it('replaces every priority label, retains unrelated labels and recovers a priority-only retry', () => {
  const s = editing();
  const task = s.f.issues.get(8)!;
  task.labels = [{ name: 'ready' }, { name: 'Priority:Low' }, { name: 'PRIORITY:legacy' }, { name: 'priority:HIGH' }, { name: 'custom' }];
  const args = s.args.filter((_, i) => ![s.args.indexOf('--input-file'), s.args.indexOf('--input-file') + 1].includes(i));
  const before = task.body;
  expect(() => s.run(['--priority', 'urgent'], args)).toThrow('PRIORITY must be');
  expect(s.f.calls).toHaveLength(0);
  let writes = 0;
  s.f.hook((_endpoint, patch) => { if (patch && ++writes === 2) throw new Error('Priority patch interrupted'); });
  expect(() => s.run(['--priority', 'medium', '--format', 'json'], args)).toThrow('Priority patch interrupted');
  s.f.hook();
  s.run(['--priority', 'medium', '--format', 'json'], args);
  expect(task.labels.map(label => label.name).sort()).toEqual(['custom', 'priority:medium', 'ready']);
  expect(JSON.parse(s.output[0]).body).not.toBe(before);
  const count = s.f.state().requests.length;
  s.run(['--priority', 'medium'], args);
  expect(s.f.state().requests).toHaveLength(count);
  s.run(['--priority', 'low'], args);
  expect(task.labels).toEqual([{ name: 'custom' }, { name: 'ready' }, { name: 'priority:low' }]);
});


it('accepts GitHub label capitalization on readback and reuses the completed edit receipt', () => {
  const s = editing();
  const task = s.f.issues.get(8)!;
  s.f.afterWrite(() => {
    task.labels = task.labels.map(label => label.name === 'priority:medium' ? { name: 'Priority:MeDiUm' } : label);
  });
  s.run(['--priority', 'medium']);
  expect(task.labels.map(label => label.name)).toEqual(['ready', 'Priority:MeDiUm']);
  const requests = s.f.state().requests.length;
  s.run(['--priority', 'medium']);
  expect(s.f.state().requests).toHaveLength(requests);
  expect(task.labels.map(label => label.name)).toEqual(['ready', 'Priority:MeDiUm']);
});
