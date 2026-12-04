import { useGithubCliFixture } from '../fixtures/github-cli-fixture.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import * as cli from '../../src/cli/cli.js';
import * as fixture from '../fixtures/fixture.js';
import { taskUrl } from '../fixtures/github-fixture.js';

const { githubCliState, request, startup } = useGithubCliFixture();

const publicationResultSchema = z.looseObject({ next: z.string(), blockers: z.array(z.unknown()) });


it('uses the selected installation and immutable role without actor fields in the tool input', async () => {
  const output = vi.fn<(value: string) => void>();
  githubCliState.f.issues.get(8)!.body += '\nRequirements updated by the author.\n';
  const file = request({ projectId: 'example', issue: 8, requestId: 'cli-reconcile', expectedVersion: 1, action: 'reconcile' });
  await cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output);
  expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ status: 'recorded' });
  expect(fs.readdirSync(githubCliState.dir)).toEqual(['config.yaml', 'request.json']);
  for (const flag of ['--config', '--role', '--session']) {
    const missing = startup(); missing.splice(missing.indexOf(flag), 2);
    expect(() => cli.runCli(['--format', 'json', ...missing, 'github-call'], output)).toThrow('requires');
  }
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--db', '/forbidden.sqlite', 'github-call'], output)).toThrow('Unknown option');
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update', 'extra'], output)).toThrow('requires tool');
  expect(() => cli.runCli(['--format', 'json', ...startup(), 'github-call'], output)).toThrow('requires tool');
  expect(() => cli.runCli(['--format', 'json', ...startup(), 'github-call', 'github.update'], output)).toThrow('input-file');
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'work.submit'], output)).toThrow('unavailable');
  fs.writeFileSync(file, 'x'.repeat(65537));
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow('65536');
  fs.writeFileSync(file, 'invalid JSON');
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow(`Invalid JSON input in ${file}; correct the file to contain valid JSON`);
});


it('rejects retired project selectors and mismatched operation identities before GitHub calls', () => {
  const output = vi.fn<(text: string) => void>();
  const file = request({ projectId: 'other', issue: 8, requestId: 'mismatch', expectedVersion: 1, action: 'reconcile' });
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow('must match');
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--project', 'other', '--input-file', file, 'github-call', 'github.update'], output)).toThrow("Unknown option '--project'");
  for (const value of [null, {}, 'example']) {
    fs.writeFileSync(file, JSON.stringify(value));
    expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow('must match');
  }
  expect(githubCliState.f.calls).toEqual([]);
});


it('returns success with published result and independent review next while preserving its canonical record', async () => {
  const output: string[] = [];
  const file = request({ projectId: 'example', issue: 8, expectedVersion: 1, requestId: 'cli-own-result', action: 'progress', pr: 17, workCycle: 1,
    progress: { sha: fixture.candidateSha, reason: 'Own result, independent decisions pending', next: 'Reviewer handoff', trigger: 'Review event', evidence: [taskUrl()], slices: [] } });
  await cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], text => output.push(text));
  const result = publicationResultSchema.parse(JSON.parse(output[0]));
  expect(result).toMatchObject({ status: 'published', ready: false, complete: false });
  expect(result.next).toContain('review');
  expect(result.blockers).not.toEqual(expect.arrayContaining([expect.objectContaining({ criterion: expect.stringContaining('stale') as unknown })]));
  expect(output[0].trim().split('\n')).toHaveLength(1);
  expect(githubCliState.f.state().progress?.sha).toBe(fixture.candidateSha);
});


it('rejects failed publication with a retry instruction and retains the result', async () => {
  githubCliState.f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw new Error('gh: Bad Gateway (HTTP 502) secret-token'); });
  const file = request({ projectId: 'example', issue: 8, expectedVersion: 1, requestId: 'cli-publication-failure', action: 'progress', pr: 17, workCycle: 1,
    progress: { sha: fixture.candidateSha, reason: 'Result', next: 'Review', trigger: 'Reply', evidence: [taskUrl()], slices: [] } });
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], vi.fn())).toThrow('retry the same command');
  expect(() => cli.runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], vi.fn())).toThrow('GitHub temporarily unavailable');
  const write = vi.fn<(text: string) => void>();
  await cli.runCli(['--format', 'json', '--config', join(githubCliState.dir, 'config.yaml'), '--issue', '8', '--format', 'json', 'task-status'], write);
  expect(JSON.parse(write.mock.calls[0][0]) as unknown).toHaveProperty(['publication', '0', 'error'], null);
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
    return parse(text, reviver) as unknown;
  });
  try {
    expect(() => cli.runCli([...startup(), '--input-file', input, 'github-call', 'github.update'], vi.fn())).toThrow(failure);
  } finally { mocked.mockRestore(); }
});

it('uses inline JSON text for compatibility publication without selecting identity in the operation', async () => {
  const output: string[] = [];
  githubCliState.f.issues.get(8)!.body += '\nRequirements updated by the author.\n';
  const text = JSON.stringify({ projectId: 'example', issue: 8, requestId: 'inline-reconcile', expectedVersion: 1, action: 'reconcile' });
  await cli.runCli(['task-update', ...startup(), '--text', text, '--format', 'json'], value => output.push(value));
  expect(JSON.parse(output[0])).toMatchObject({ status: 'recorded' });
});

it('refuses malformed inline operations through the same concise JSON boundary', () => {
  expect(() => cli.runCli(['task-update', ...startup(), '--text', '{invalid'], () => {})).toThrow('Invalid JSON input in <inline>');
});

it('validates whole-request JSON before rewriting the compatibility publication verb', async () => {
  const file = join(githubCliState.dir, 'whole-request.json');
  githubCliState.f.issues.get(8)!.body += '\nRequirements updated by the author.\n';
  const text = JSON.stringify({ projectId: 'example', issue: 8, requestId: 'whole-reconcile', expectedVersion: 1, action: 'reconcile' });
  fs.writeFileSync(file, JSON.stringify({ text, format: 'json' }));
  const output: string[] = [];
  await cli.runCli(['task-update', ...startup(), '--input', file], value => output.push(value));
  expect(JSON.parse(output[0])).toMatchObject({ status: 'recorded' });
});
