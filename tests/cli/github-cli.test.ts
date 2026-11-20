import { useGithubCliFixture } from '../fixtures/github-cli-fixture.js';
import { githubNativeExec } from '../../src/github/github-native.ts';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';
import * as fixture from '../fixtures/fixture.js';
import recorded from '../fixtures/attachments-full.json' with { type: 'json' };
import { canonicalState, taskUrl } from '../fixtures/github-fixture.js';
import { githubCommandInput } from '../../src/cli/github-cli-input.js';

const { githubCliState, request } = useGithubCliFixture();


it('uses the selected repository for issue and PR observations with overlapping numbers', async () => {
  const configPath = join(githubCliState.dir, 'two.yaml'); fs.writeFileSync(configPath, stringify(githubCliState.f.config));
  const args = ['--config', configPath, '--issue', '8', '--format', 'json'];
  await runCli(['--format', 'json', ...args, 'task-status'], () => {});
  await runCli(['--format', 'json', ...args, '--pr', '17', 'pr-status'], () => {});
  expect(githubCliState.f.calls.length).toBeGreaterThan(0);
  expect(githubCliState.f.calls.every(call => call.endpoint === 'graphql' || call.endpoint.includes('maddevsio/i247'))).toBe(true);
  const nativeReads = vi.mocked(githubNativeExec).mock.calls.filter(call => call[1]?.includes('graphql'));
  expect(nativeReads).toHaveLength(1);
  expect(JSON.parse(String(nativeReads[0][2]?.input)) as unknown).toHaveProperty(['variables'], { owner: 'maddevsio', name: 'i247' });
  githubCliState.f.calls.length = 0;
  const file = request({ projectId: 'other', issue: 8, requestId: 'cross-project', expectedVersion: 1, action: 'reconcile' });
  expect(() => runCli(['--format', 'json', '--config', configPath, '--role', 'implementer', '--session', 'builder', '--input-file', file, 'github-call', 'github.update'], () => {})).toThrow('must match');
  expect(githubCliState.f.calls).toEqual([]);
});


it('uses issue 12 facts for task status and the explicitly selected PR contract', async () => {
  const state = canonicalState(12); state.assignment!.scope = ['TASK-IMPL']; githubCliState.f.setState(state);
  const output: string[] = [];
  const write = (value: string) => { output.push(value); };
  const args = ['--config', join(githubCliState.dir, 'config.yaml'), '--format', 'json'];
  await runCli(['--format', 'json', ...args, '--issue', '12', 'task-status'], write);
  expect(JSON.parse(output.at(-1)!)).toHaveProperty('decisions', expect.arrayContaining([expect.objectContaining({ scope: 'TASK-REVIEW' })]));
  expect(() => runCli(['--format', 'json', ...args, '--pr', '17', '--sha', fixture.candidateSha, '--issue', '12', '--role', 'implementer', '--session', 'builder', 'pr-check'], write)).toThrow('Delivery blocked');
  expect(githubCliState.f.pull.body).toContain('Closes #12');
  expect(githubCliState.f.pull.body).not.toContain('P8-OUTPUT');
});


it('scopes ordinary PR render, publication and delivery to ISSUE without a new contract or pilot fallback', async () => {
  const issue = { ...githubCliState.f.issues.get(18)!, number: 29, html_url: taskUrl(29), body: '## Outcome and problem\n\nOrdinary task requirements.\n' };
  githubCliState.f.issues.set(29, issue);
  const args = ['--config', join(githubCliState.dir, 'config.yaml'), '--pr', '17', '--issue', '29', '--format', 'json'];
  const output: string[] = [];
  const write = (text: string) => { output.push(text); };
  await runCli(['--format', 'json', ...args, 'pr-status'], write);
  const status: unknown = JSON.parse(output.pop()!);
  expect(status).toHaveProperty('owner', expect.stringContaining('Unknown'));
  const rows = ['TASK-IMPL', 'TASK-CHECK', 'TASK-REVIEW', 'TASK-ACCEPTANCE'].map(id => ({ id }));
  expect(status).toMatchObject({ rows });
  expect(status).toHaveProperty('rows.0.verdict', 'unknown');
  expect(githubCliState.f.calls.some(call => call.endpoint.endsWith('/issues/8'))).toBe(false);
  expect(githubCliState.f.calls.some(call => call.patch)).toBe(false);
  const human = githubCliState.f.pull.body;
  await runCli(['--format', 'json', ...args, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
  expect(JSON.parse(output.pop()!) as unknown).toHaveProperty(['changed'], true);
  expect(githubCliState.f.pull.body).toContain(human.trim());
  expect(githubCliState.f.pull.body).toContain('Closes #29');
  expect(githubCliState.f.pull.body).not.toContain('P8-');
  await runCli(['--format', 'json', ...args, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
  expect(JSON.parse(output.pop()!) as unknown).toHaveProperty(['changed'], false);
  for (const command of ['pr-check', 'task-deliver']) {
    expect(() => runCli(['--format', 'json', ...args, '--sha', fixture.candidateSha, '--role', 'implementer', '--session', 'builder', command], write)).toThrow('Delivery blocked');
    expect(JSON.parse(output.pop()!) as unknown).toHaveProperty(['ready'], false);
  }
  expect(() => runCli(['--format', 'json', ...args, '--contract', 'ci-cache', '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write)).toThrow('Unknown option');
  expect(() => runCli(args.filter(value => value !== '--issue' && value !== '29').concat('pr-status'), write)).toThrow('schema-valid input');
  for (const value of ['0', '9007199254740992', 'bad']) expect(() => runCli(['--format', 'json', ...args, '--issue', value, 'pr-status'], write)).toThrow(/positive integer|safe integer/);
});


it('integrates count, full+json reads, immediate downloads and JSON without signed URLs into task-status', async () => {

    Object.assign(githubCliState.f.issues.get(8)!, { body_html: '<img src="https://example.com/body.png">', user: { login: 'body-author' }, created_at: '2026-11-12T00:00:00Z' });
    githubCliState.f.comments.set(8, [{ ...recorded.comments[0], body: '', html_url: 'https://github.com/example/repo/issues/8#issuecomment-1' }]);
    const config = join(githubCliState.dir, 'config.yaml'); fs.writeFileSync(config, stringify(githubCliState.f.config));
    const args = ['--config', config, '--issue', '8', 'task-status'];
    const output = vi.fn<(text: string) => void>();
    await runCli(args, output);
    expect(output.mock.calls[0][0]).toContain('attachments: 2');
    expect(vi.mocked(githubNativeExec).mock.calls.filter(call => String(call[1]?.[1]).includes('/issues/8')).every(call => call[1]?.includes('Accept: application/vnd.github.full+json'))).toBe(true);
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response('PNG', { headers: { 'content-type': 'image/png' } })));
    await runCli([...args, '--attachments', join(githubCliState.dir, 'images'), '--format', 'json'], output);
    const result: unknown = JSON.parse(output.mock.calls[1][0]);
    expect(result).toHaveProperty('attachments.count', 2);
    expect(result).toHaveProperty('attachments.files.length', 2);
    expect(output.mock.calls[1][0]).not.toContain('jwt=');
    await runCli([...args, '--attachments', join(githubCliState.dir, 'images')], output);
    expect(output.mock.calls[2][0]).toContain('comment 6828290802');
    expect(githubCliState.f.calls.some(call => call.patch)).toBe(false);
    Object.assign(githubCliState.f.issues.get(8)!, { body_html: null }); githubCliState.f.comments.clear();
    await runCli(args, output);
    expect(output.mock.calls[3][0]).toContain('attachments: 0');
    await runCli([...args, '--format', 'json'], output);
    expect(JSON.parse(output.mock.calls[4][0]) as unknown).toHaveProperty(['attachments'], { count: 0, files: [] });
});

it('refuses GitHub status selectors without a configuration before observation', () => {
  expect(() => githubCommandInput('task-status', { project: 'example', issue: '8' }, ['task-status'])).toThrow('GitHub status requires config, project and positive issue/PR number');
});
