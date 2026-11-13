import * as files from 'node:fs';
import { expect, it } from 'vitest';
import { editing, interruptRequirementsPatch, template } from './task-edit-fixture.js';
import { readBodyState } from '../src/github-body.js';

it('normalizes a malformed external issue and reuses its durable receipt after interruption', () => {
  const s = editing();
  s.f.issues.get(8)!.body = 'External issue without a factory template';
  s.f.issues.get(8)!.labels = [{ name: 'custom' }];
  s.run(['--dry-run', '--format', 'json']);
  expect(JSON.parse(s.output[0])).toMatchObject({ labels: ['custom', 'ready'], dryRun: true });
  expect(s.f.calls.some(call => call.patch)).toBe(false);
  interruptRequirementsPatch(s, () => { expect(s.f.state().assignment).toBeNull(); });
  const started = s.f.state();
  expect(started).toMatchObject({ assignment: null, binding: null, requirements: { snapshot: template.trim() } });
  expect(started.requests[0].command!.finishedAt).toBeNull();
  s.f.hook();
  s.run(['--format', 'json']);
  const result = JSON.parse(s.output.at(-1)!);
  const completed = readBodyState(result.body, started.issue)!;
  expect(result).toMatchObject({ labels: ['custom', 'ready'], next: 'Coordinator may assign task #8' });
  expect(completed.requests).toHaveLength(1);
  expect(completed.requests[0]).toMatchObject({ id: started.requests[0].id, command: { exit: 0 } });
  const before = s.f.issues.get(8)!.body;
  s.run();
  expect(s.f.issues.get(8)!.body).toBe(before);
});

it('requires full valid input to normalize external issues before any write', () => {
  const s = editing();
  s.f.issues.get(8)!.body = 'External issue';
  const withoutInput = s.args.filter((_, i) => i !== s.args.indexOf('--input-file') && i !== s.args.indexOf('--input-file') + 1);
  expect(() => s.run(['--state', 'auto'], withoutInput)).toThrow('--input-file <full-template.md>');
  files.writeFileSync(s.input, template.slice(template.indexOf('## ')));
  expect(() => s.run()).toThrow('complete template header');
  files.writeFileSync(s.input, template.replace('| Parent |', '| Unknown |'));
  expect(() => s.run()).toThrow('Expected header row');
  expect(s.f.calls.some(call => call.patch)).toBe(false);
});
