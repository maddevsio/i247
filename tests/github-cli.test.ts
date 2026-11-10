import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { canonicalState, githubFixture, taskUrl } from './github-fixture.js';
import { observePr } from '../src/pr-observation.js';
import { candidateSha } from './fixture.js';
import { runCli } from '../src/cli.js';
import { prStatus } from '../src/pr-status.js';
import { temporaryDirectory } from './temp-directory.js';
import { startMcp } from '../src/stdio.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('../src/stdio.js', () => ({ startMcp: vi.fn((_tools, close: () => void) => close()) }));
let f: ReturnType<typeof githubFixture>;
let dir: string;
let removeDirectory: () => void;
beforeEach(() => { vi.mocked(execFileSync).mockReset(); f = githubFixture(); const temp = temporaryDirectory('github-cli-'); dir = temp.path; removeDirectory = temp.remove; });
afterEach(() => { removeDirectory(); });
const startup = () => ['--config', 'examples/factory.yaml', '--role', 'implementer', '--session', 'builder'];
function request(value: unknown) { const path = join(dir, 'request.json'); fs.writeFileSync(path, JSON.stringify(value)); return path; }

it('runs a GitHub-only immutable-role tool process and stdio without a Store or actor fields in tool input', () => {
  const output = vi.fn<(value: string) => void>();
  const file = request({ projectId: 'sample', issue: 8, requestId: 'cli-reconcile', expectedVersion: 1, action: 'reconcile' });
  runCli([...startup(), '--input-file', file, 'github-call', 'github.update'], output);
  expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ status: 'recorded' });
  runCli([...startup(), 'github-serve'], output);
  expect(startMcp).toHaveBeenCalled();
  expect(fs.readdirSync(dir)).toEqual(['request.json']);
  for (const flag of ['--config', '--role', '--session']) {
    const missing = startup(); missing.splice(missing.indexOf(flag), 2);
    expect(() => runCli([...missing, 'github-serve'], output)).toThrow('requires');
  }
  expect(() => runCli([...startup(), '--db', '/forbidden.sqlite', 'github-serve'], output)).toThrow('no database');
  expect(() => runCli([...startup(), 'github-serve', 'extra'], output)).toThrow('no tool input');
  expect(() => runCli([...startup(), '--input-file', file, 'github-serve'], output)).toThrow('no tool input');
  expect(() => runCli([...startup(), 'github-call'], output)).toThrow('requires tool');
  expect(() => runCli([...startup(), 'github-call', 'github.update'], output)).toThrow('input-file');
  expect(() => runCli([...startup(), '--input-file', file, 'github-call', 'work.submit'], output)).toThrow('unavailable');
  fs.writeFileSync(file, 'x'.repeat(65537));
  expect(() => runCli([...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow('65536');
  fs.writeFileSync(file, 'invalid JSON');
  expect(() => runCli([...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow();
});

it('prints published-but-blocked result and rejects completion while preserving its canonical record', () => {
  const output: string[] = [];
  const file = request({ projectId: 'sample', issue: 8, expectedVersion: 1, requestId: 'cli-own-result', action: 'progress', pr: 17, workCycle: 1,
    progress: { sha: candidateSha, reason: 'Own result, independent decisions pending', next: 'Reviewer handoff', trigger: 'Review event', evidence: [taskUrl()], slices: [] } });
  expect(() => runCli([...startup(), '--input-file', file, 'github-call', 'github.update'], text => output.push(text))).toThrow('delivery remains blocked');
  expect(JSON.parse(output[0])).toMatchObject({ status: 'published', ready: false, complete: false });
  expect(f.state().progress?.sha).toBe(candidateSha);
});

it('delivers through mandatory current-table gate, with exact candidate and explicit configured scope', () => {
  f.config.projects.sample.githubReadiness!.outcomes[0].source = 'ci';
  const configPath = join(dir, 'factory.yaml'); fs.writeFileSync(configPath, stringify(f.config));
  const args = ['--config', configPath, '--project', 'sample', '--pr', '17', '--format', 'json'];
  const output: string[] = [];
  const write = (value: string) => { output.push(value); };
  expect(() => runCli([...args, 'pr-check'], write)).toThrow('Delivery blocked');
  runCli([...args, 'pr-check'], write);
  expect(JSON.parse(output.at(-1)!)).toMatchObject({ ready: true, changed: false });
  runCli([...args, '--sha', candidateSha, 'task-deliver'], write);
  expect(JSON.parse(output.at(-1)!).ready).toBe(true);
  for (const extras of [[], ['--sha', 'bad']]) expect(() => runCli([...args, ...extras, 'task-deliver'], write)).toThrow('exact full SHA');
  expect(() => runCli([...args, '--sha', 'b'.repeat(40), 'task-deliver'], write)).toThrow('Delivery blocked');
  expect(() => runCli([...args, '--contract', 'ci-cache', 'pr-check'], write)).toThrow('Delivery blocked');
});

it('uses issue 12 facts for task status and the explicitly selected PR contract', () => {
  const state = canonicalState(12); state.assignment!.scope = ['P12-RESULT']; f.setState(state);
  const output: string[] = [];
  const write = (value: string) => { output.push(value); };
  const args = ['--config', 'examples/factory.yaml', '--project', 'sample', '--format', 'json'];
  runCli([...args, '--issue', '12', 'task-status'], write);
  expect(JSON.parse(output.at(-1)!).decisions.map((item: { scope: string }) => item.scope)).toContain('P12-REVIEW');
  expect(() => runCli([...args, '--pr', '17', '--sha', candidateSha, '--contract', 'worker-protocol', 'pr-check'], write)).toThrow('Delivery blocked');
  expect(f.pull.body).toContain('P12-RESULT');
  expect(f.pull.body).toContain(taskUrl(12));
  expect(f.pull.body).not.toContain('P8-OUTPUT');
});

it('supports guarded prose input through the publisher CLI and rejects incomplete/invalid guards', () => {
  const args = ['--config', 'examples/factory.yaml', '--project', 'sample', '--pr', '17', '--format', 'json'];
  const write = vi.fn<(value: string) => void>();
  const prose = join(dir, 'prose.md'); fs.writeFileSync(prose, 'Concise owner/stop/next. Evidence: '+taskUrl());
  const hash = prStatus(f.config.projects.sample.githubReadiness!, observePr(f.config.projects.sample.githubReadiness!, 17)).bodyHash;
  expect(() => runCli([...args, '--prose-file', prose, 'pr-status-update'], write)).toThrow('both');
  expect(() => runCli([...args, '--expected-body-hash', hash, 'pr-status-update'], write)).toThrow('both');
  expect(() => runCli([...args, '--prose-file', prose, '--expected-body-hash', 'bad', 'pr-status-update'], write)).toThrow('SHA-256');
  runCli([...args, '--prose-file', prose, '--expected-body-hash', hash, 'pr-status-update'], write);
  expect(JSON.parse(write.mock.calls[0][0]).changed).toBe(true);
});
