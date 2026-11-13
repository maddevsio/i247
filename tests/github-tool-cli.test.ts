import { githubCliState, request, startup } from './github-cli-fixture.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as cli from '../src/cli.js';
import * as fixture from './fixture.js';
import { taskUrl } from './github-fixture.js';


it('runs a GitHub-only immutable-role tool command without a Store or actor fields in tool input', () => {
  const output = vi.fn<(value: string) => void>();
  const file = request({ projectId: 'example', issue: 8, requestId: 'cli-reconcile', expectedVersion: 1, action: 'reconcile' });
  cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output);
  expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ status: 'recorded' });
  expect(fs.readdirSync(githubCliState.dir)).toEqual(['config.yaml', 'request.json']);
  for (const flag of ['--config', '--role', '--session', '--project']) {
    const missing = startup(); missing.splice(missing.indexOf(flag), 2);
    expect(() => cli.runCli(['--format', 'json', ...missing, 'github-call'], output)).toThrow('requires');
  }
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--db', '/forbidden.sqlite', 'github-call'], output)).toThrow('no database');
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update', 'extra'], output)).toThrow('requires tool');
  expect(() => cli.runCli(['--format', 'json', ...startup(), 'github-call'], output)).toThrow('requires tool');
  expect(() => cli.runCli(['--format', 'json', ...startup(), 'github-call', 'github.update'], output)).toThrow('input-file');
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'work.submit'], output)).toThrow('unavailable');
  fs.writeFileSync(file, 'x'.repeat(65537));
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow('65536');
  fs.writeFileSync(file, 'invalid JSON');
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow(`Invalid JSON input in ${file}; correct the file to contain valid JSON`);
});


it('rejects unknown and mismatched startup projects before GitHub calls', () => {
  const output = vi.fn();
  const file = request({ projectId: 'other', issue: 8, requestId: 'mismatch', expectedVersion: 1, action: 'reconcile' });
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow('must match');
  const unknown = startup(); unknown[unknown.indexOf('--project') + 1] = 'other';
  expect(() => cli.runCli(['--format', 'json', ...unknown, '--input-file', file, 'github-call', 'github.update'], output)).toThrow('Unknown project');
  for (const value of [null, {}, 'example']) {
    fs.writeFileSync(file, JSON.stringify(value));
    expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow('must match');
  }
  expect(githubCliState.f.calls).toEqual([]);
});


it('returns success with published result and independent review next while preserving its canonical record', () => {
  const output: string[] = [];
  const file = request({ projectId: 'example', issue: 8, expectedVersion: 1, requestId: 'cli-own-result', action: 'progress', pr: 17, workCycle: 1,
    progress: { sha: fixture.candidateSha, reason: 'Own result, independent decisions pending', next: 'Reviewer handoff', trigger: 'Review event', evidence: [taskUrl()], slices: [] } });
  cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], text => output.push(text));
  expect(JSON.parse(output[0])).toMatchObject({ status: 'published', ready: false, complete: false });
  expect(JSON.parse(output[0]).next).toContain('review');
  expect(JSON.parse(output[0]).blockers).not.toEqual(expect.arrayContaining([expect.objectContaining({ criterion: expect.stringContaining('stale') })]));
  expect(output[0].trim().split('\n')).toHaveLength(1);
  expect(githubCliState.f.state().progress?.sha).toBe(fixture.candidateSha);
});


it('rejects failed publication with a retry instruction and retains the result', () => {
  githubCliState.f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw new Error('gh: Bad Gateway (HTTP 502) secret-token'); });
  const file = request({ projectId: 'example', issue: 8, expectedVersion: 1, requestId: 'cli-publication-failure', action: 'progress', pr: 17, workCycle: 1,
    progress: { sha: fixture.candidateSha, reason: 'Result', next: 'Review', trigger: 'Reply', evidence: [taskUrl()], slices: [] } });
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], vi.fn())).toThrow('Retry the same command with requestId=cli-publication-failure');
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], vi.fn())).toThrow('GitHub API error (HTTP 502)');
  const write = vi.fn();
  cli.runCli(['--format', 'json', '--config', join(githubCliState.dir, 'config.yaml'), '--project', 'example', '--issue', '8', '--format', 'json', 'task-status'], write);
  expect(JSON.parse(write.mock.calls[0][0]).publication[0].error).toBe('GitHub API error (HTTP 502)');
  expect(write.mock.calls[0][0]).not.toContain('secret-token');
  expect(githubCliState.f.state().progress?.sha).toBe(fixture.candidateSha);
});


it('preserves unexpected failures inside the JSON parser', () => {
  const input = request({ projectId: 'example' });
  const source = fs.readFileSync(input, 'utf8');
  const failure = new TypeError('Unexpected parser failure');
  const parse = JSON.parse;
  const mocked = vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) => {
    if (text === source) throw failure;
    return parse(text, reviver);
  });
  try {
    expect(() => cli.runCli([...startup(), '--input-file', input, 'github-call', 'github.update'], vi.fn())).toThrow(failure);
  } finally { mocked.mockRestore(); }
});

it('uses inline JSON text for compatibility publication without selecting identity in the operation', () => {
  const output: string[] = [];
  const text = JSON.stringify({ projectId: 'example', issue: 8, requestId: 'inline-reconcile', expectedVersion: 1, action: 'reconcile' });
  cli.runCli(['task-update', ...startup(), '--text', text, '--format', 'json'], value => output.push(value));
  expect(JSON.parse(output[0])).toMatchObject({ status: 'recorded' });
});

it('refuses malformed inline operations through the same concise JSON boundary', () => {
  expect(() => cli.runCli(['task-update', ...startup(), '--text', '{invalid'], () => {})).toThrow('Invalid JSON input in <inline>');
});

it('validates whole-request JSON before rewriting the compatibility publication verb', () => {
  const file = join(githubCliState.dir, 'whole-request.json');
  const text = JSON.stringify({ projectId: 'example', issue: 8, requestId: 'whole-reconcile', expectedVersion: 1, action: 'reconcile' });
  fs.writeFileSync(file, JSON.stringify({ project: 'example', text, format: 'json' }));
  const startupArgs = startup();
  startupArgs.splice(startupArgs.indexOf('--project'), 2);
  const output: string[] = [];
  cli.runCli(['task-update', ...startupArgs, '--input', file], value => output.push(value));
  expect(JSON.parse(output[0])).toMatchObject({ status: 'recorded' });
});
