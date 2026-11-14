import { expect, it } from 'vitest';
import * as files from 'node:fs';
import { editing, template } from '../fixtures/task-edit-fixture.js';
import { runCli } from '../../src/cli/cli.js';

it('validates edit provenance before writes and emits exactly one line in JSON and persisted output', () => {
  const s = editing();
  files.writeFileSync(s.input, template.replace('New requirements.', 'Found in: #11\nNew requirements.'));
  expect(() => s.run(['--found-in', '#11'])).toThrow('Input line "Found in: #11": the tool writes');
  expect(() => s.run(['--found-in', '#11,#8'])).toThrow('one finding');
  expect(s.f.calls.some(call => call.patch)).toBe(false);
  files.writeFileSync(s.input, template);
  s.run(['--found-in', '#11', '--dry-run', '--format', 'json']);
  expect(JSON.parse(s.output[0]).body.match(/^Found in:/gm)).toHaveLength(1);
  s.run(['--found-in', '#11', '--format', 'json']);
  expect(s.f.issues.get(8)!.body.match(/^Found in:/gm)).toHaveLength(1);
  expect(JSON.parse(s.output[1]).body).toContain('Found in: #11');
});

it.each(['task-new', 'task-edit'])('documents generated headers in %s help', command => {
  const output: string[] = [];
  runCli([command, '--help'], text => output.push(text));
  expect(output[0]).toContain('--found-in');
  expect(output[0]).toContain('tool writes Found in:');
  expect(output[0]).toContain('execution status and production metadata');
  expect(output[0]).toContain('omit these headers from input');
});
