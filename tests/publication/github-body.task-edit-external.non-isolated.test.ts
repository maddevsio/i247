import * as files from 'node:fs';
import { expect, it } from 'vitest';
import { editing, interruptRequirementsPatch, template } from '../fixtures/task-edit-fixture.js';
import { githubBodySchema } from '../fixtures/input/github-request.js';
import { readBodyState } from '../fixtures/github-update/legacy-issue-body.js';

it('normalizes a malformed external issue and reuses its durable receipt after interruption', async () => {
  const s = editing();
  s.f.issues.get(8)!.body = 'External issue without a factory template';
  s.f.issues.get(8)!.labels = [{ name: 'custom' }];
  await s.run(['--dry-run', '--format', 'json']);
  expect(JSON.parse(s.output[0])).toMatchObject({ labels: ['custom', 'ready'], dryRun: true });
  expect(s.f.calls.some(call => call.patch)).toBe(false);
  interruptRequirementsPatch(s, () => { expect(s.f.state().assignment).toBeNull(); });
  const started = s.f.state();
  expect(started).toMatchObject({ assignment: null, binding: null, requirements: { snapshot: template.trim() } });
  expect(started.requests[0].command!.finishedAt).toBeNull();
  s.f.hook();
  await s.run(['--format', 'json']);
  const result: unknown = JSON.parse(s.output.at(-1)!);
  const completed = readBodyState(githubBodySchema.parse(result).body, started.issue)!;
  expect(result).toMatchObject({ labels: ['custom', 'ready'], next: 'Coordinator may assign task #8' });
  expect(completed.requests).toHaveLength(1);
  expect(completed.requests[0]).toMatchObject({ id: started.requests[0].id, command: { exit: 0 } });
  const before = s.f.issues.get(8)!.body;
  await s.run();
  expect(s.f.issues.get(8)!.body).toBe(before);
});

it('requires full valid input to normalize external issues before any write', () => {
  const s = editing();
  s.f.issues.get(8)!.body = 'External issue';
  const withoutInput = s.args.filter((_, i) => i !== s.args.indexOf('--input-file') && i !== s.args.indexOf('--input-file') + 1);
  expect(() => s.run(['--state', 'auto'], withoutInput)).toThrow('Expected section');
  files.writeFileSync(s.input, '| Parent | — |\n\n' + template);
  expect(() => s.run()).toThrow('no header or preamble');
  files.writeFileSync(s.input, template.replace('## In scope', '## Unknown'));
  expect(() => s.run()).toThrow('Expected section');
  expect(s.f.calls.some(call => call.patch)).toBe(false);
});
