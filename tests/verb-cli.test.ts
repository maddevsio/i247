import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { githubFixture } from './github-fixture.js';
import { temporaryDirectory } from './temp-directory.js';

import { runCli } from '../src/cli.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
beforeEach(() => { vi.mocked(execFileSync).mockReset(); githubFixture(); });
const args = ['--config', 'examples/factory.yaml', '--project', 'sample', '--role', 'implementer', '--session', 'builder', '--issue', '8'];

it('dispatches meaning-only CLI verbs with one next line and machine JSON', () => {
  const output: string[] = [];
  runCli([...args, 'task-start'], value => output.push(value));
  expect(output[0]).toMatch(/^next: [^\n]+\n$/);
  runCli([...args, '--format', 'json', 'task-start'], value => output.push(value));
  expect(JSON.parse(output[1])).toMatchObject({ command: 'task-start', requestId: expect.stringContaining('verb-') });
});

it('reads notes and maps meaning arguments, rejecting malformed selectors and extra identity fields', () => {
  const directory = temporaryDirectory('verb-notes-');
  const notes = join(directory.path, 'notes.txt'); writeFileSync(notes, 'Independent findings');
  const reviewer = [...args]; reviewer[5] = 'reviewer'; reviewer[7] = 'reviewer';
  expect(() => runCli([...reviewer, '--pr', '17', '--verdict', 'approve', '--notes', notes, 'review'], () => {})).toThrow('owned');
  expect(() => runCli([...args, '--pr', '17', '--summary', 'Result', 'task-result'], () => {})).toThrow('Result outside');
  for (const extra of [[], ['--db', 'forbidden'], ['extra'], ['--summary', 'irrelevant']]) {
    const selected = extra.length ? args : args.slice(0, -2);
    expect(() => runCli([...selected, ...extra, 'task-start'], () => {})).toThrow('Verb requires');
  }
  for (const value of ['0', '-1', '1.5', 'abc']) expect(() => runCli([...args.slice(0, -1), value, 'task-start'], () => {})).toThrow('positive integer');
  expect(() => runCli([...args, '--format', 'markdown', 'task-start'], () => {})).toThrow('format');
  expect(() => runCli([...args, '--target-role', 'reviewer', '--target-session', 'reviewer', 'task-assign'], () => {})).toThrow('Only coordinator');
  expect(() => runCli([...args, '--target-role', 'reviewer', 'task-release'], () => {})).toThrow('Only coordinator');
  expect(() => runCli([...args, '--pr', '17', 'deliver'], () => {})).toThrow('Only coordinator');
  directory.remove();
});
