import { expect, it } from 'vitest';
import { editing } from '../fixtures/task-edit-fixture.js';
import { z } from 'zod';
import { cliHelp } from '../../src/cli/help.js';
import { schemaDocument } from '../../src/cli/command-schema.js';

const emittedEditSchema = z.fromJSONSchema(schemaDocument('task-edit').input);

it.each(['backlog', 'ready', 'waiting', 'untriaged'])('refuses omitted state from %s without any write, including dry runs', current => {
  const s = editing();
  const issue = s.f.issues.get(8)!;
  issue.labels = current === 'untriaged' ? [] : [{ name: current.toUpperCase() }];
  const before = structuredClone(issue);
  const args = s.args.slice(0, -2);
  for (const flags of [[], ['--dry-run'], ['--format', 'json']]) {
    expect(() => s.run(flags, args)).toThrow(`task-edit requires --state auto|backlog; current state: ${current}; allowed values: auto, backlog`);
    expect(issue).toEqual(before);
    expect(s.f.calls.some(call => call.patch)).toBe(false);
    expect(s.f.state().requests).toHaveLength(0);
  }
  const noContent = args.slice(0, -2);
  expect(() => s.run([], noContent)).toThrow(`current state: ${current}; allowed values: auto, backlog`);
  expect(issue).toEqual(before);

});

it('explains explicit state results in text and JSON, including dry runs and blocked dependencies', async () => {
  const s = editing();
  await s.run(['--state', 'backlog', '--format', 'json']);
  expect(JSON.parse(s.output[0]) as unknown).toHaveProperty('state', { from: 'ready', to: 'backlog', reason: 'explicit --state backlog' });
  await s.run(['--state', 'backlog', '--dry-run']);
  expect(s.output[1]).toContain('state: backlog -> backlog: explicit --state backlog');
  const supervisor = s.args.map(arg => arg === 'coordinator' ? 'supervisor' : arg);
  await s.run(['--format', 'json'], supervisor);
  expect(JSON.parse(s.output[2]) as unknown).toHaveProperty('state', { from: 'backlog', to: 'ready', reason: 'all dependencies closed' });
  s.f.native.issues.get(8)!.blockedBy.nodes = [s.f.native.issues.get(11)!];
  await s.run(['--dry-run', '--format', 'json']);
  expect(JSON.parse(s.output[3]) as unknown).toHaveProperty('state', { from: 'ready', to: 'waiting', reason: 'open dependencies' });
  await s.run();
  expect(s.output[4]).toContain('state: ready -> waiting: open dependencies');
});

it('warns in preview and execution when explicitly removing READY', async () => {
  const s = editing();
  await s.run(['--state', 'backlog', '--dry-run']);
  expect(s.output[0]).toContain('warning: This removes ready.');
  expect(s.f.calls.some(call => call.patch)).toBe(false);
  await s.run(['--state', 'backlog', '--format', 'json']);
  expect(JSON.parse(s.output[1]) as unknown).toHaveProperty('warning', expect.stringContaining('This removes ready.'));
  await s.run(['--state', 'backlog', '--dry-run', '--format', 'json']);
  expect(JSON.parse(s.output[2]) as unknown).not.toHaveProperty('warning');
});

it('advertises required state in help and the input contract', () => {
  expect(cliHelp('task-edit')).toContain('--state value');
  expect(cliHelp('task-edit')).not.toContain('[--state value]');
  const schema = emittedEditSchema;
  expect(schema.safeParse({ issue: '8', text: 'Edit' }).success).toBe(false);
  expect(schema.safeParse({ issue: '8', state: 'auto' }).success).toBe(true);
});
