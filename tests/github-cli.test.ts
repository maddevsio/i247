import recorded from './fixtures/attachments-full.json' with { type: 'json' };
import { commandReceipt } from '../src/command-receipt.js';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { canonicalState, githubFixture, taskUrl } from './github-fixture.js';
import { readinessForIssue, observePr } from '../src/pr-observation.js';
import { runCli } from '../src/cli.js';
import { prStatus } from '../src/pr-status.js';
import { temporaryDirectory } from './temp-directory.js';
import * as fixture from './fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
let dir: string;
let removeDirectory: () => void;
beforeEach(() => { vi.mocked(execFileSync).mockReset(); f = githubFixture(); const temp = temporaryDirectory('github-cli-'); dir = temp.path; removeDirectory = temp.remove; fs.writeFileSync(join(dir, 'config.yaml'), stringify(fixture.configuration())); });
afterEach(() => { removeDirectory(); vi.unstubAllGlobals(); });
const startup = () => ['--config', join(dir, 'config.yaml'), '--role', 'implementer', '--session', 'builder', '--project', 'sample'];
function request(value: unknown) { const path = join(dir, 'request.json'); fs.writeFileSync(path, JSON.stringify(value)); return path; }

it('runs a GitHub-only immutable-role tool command without a Store or actor fields in tool input', () => {
  const output = vi.fn<(value: string) => void>();
  const file = request({ projectId: 'sample', issue: 8, requestId: 'cli-reconcile', expectedVersion: 1, action: 'reconcile' });
  runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output);
  expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ status: 'recorded' });
  expect(fs.readdirSync(dir)).toEqual(['config.yaml', 'request.json']);
  for (const flag of ['--config', '--role', '--session', '--project']) {
    const missing = startup(); missing.splice(missing.indexOf(flag), 2);
    expect(() => runCli(['--format', 'json', ...missing, 'github-call'], output)).toThrow('requires');
  }
  expect(() => runCli(['--format', 'json', ...startup(), '--db', '/forbidden.sqlite', 'github-call'], output)).toThrow('no database');
  expect(() => runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update', 'extra'], output)).toThrow('requires tool');
  expect(() => runCli(['--format', 'json', ...startup(), 'github-call'], output)).toThrow('requires tool');
  expect(() => runCli(['--format', 'json', ...startup(), 'github-call', 'github.update'], output)).toThrow('input-file');
  expect(() => runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'work.submit'], output)).toThrow('unavailable');
  fs.writeFileSync(file, 'x'.repeat(65537));
  expect(() => runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow('65536');
  fs.writeFileSync(file, 'invalid JSON');
  expect(() => runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow(`Invalid JSON input in ${file}; correct the file to contain valid JSON`);
});

it('rejects unknown and mismatched startup projects before GitHub calls', () => {
  const output = vi.fn();
  const file = request({ projectId: 'other', issue: 8, requestId: 'mismatch', expectedVersion: 1, action: 'reconcile' });
  expect(() => runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow('must match');
  const unknown = startup(); unknown[unknown.indexOf('--project') + 1] = 'other';
  expect(() => runCli(['--format', 'json', ...unknown, '--input-file', file, 'github-call', 'github.update'], output)).toThrow('Unknown project');
  for (const value of [null, {}, 'sample']) {
    fs.writeFileSync(file, JSON.stringify(value));
    expect(() => runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], output)).toThrow('must match');
  }
  expect(f.calls).toEqual([]);
});

it('uses the selected repository for issue and PR observations with overlapping numbers', () => {
  f.config.projects.other = structuredClone(f.config.projects.sample);
  f.config.projects.other.githubReadiness!.repository = 'other/repo';
  f.config.projects.other.githubReadiness!.ciSource!.repository = 'other/repo';
  const configPath = join(dir, 'two.yaml'); fs.writeFileSync(configPath, stringify(f.config));
  const args = ['--config', configPath, '--project', 'sample', '--issue', '8', '--format', 'json'];
  runCli(['--format', 'json', ...args, 'task-status'], () => {});
  runCli(['--format', 'json', ...args, '--pr', '17', 'pr-status'], () => {});
  expect(f.calls.length).toBeGreaterThan(0);
  expect(f.calls.every(call => call.endpoint.includes('maddevsio/project-24-7'))).toBe(true);
  f.calls.length = 0;
  const file = request({ projectId: 'other', issue: 8, requestId: 'cross-project', expectedVersion: 1, action: 'reconcile' });
  expect(() => runCli(['--format', 'json', '--config', configPath, '--role', 'implementer', '--session', 'builder', '--project', 'sample', '--input-file', file, 'github-call', 'github.update'], () => {})).toThrow('must match');
  expect(f.calls).toEqual([]);
});

it('returns success with published result and independent review next while preserving its canonical record', () => {
  const output: string[] = [];
  const file = request({ projectId: 'sample', issue: 8, expectedVersion: 1, requestId: 'cli-own-result', action: 'progress', pr: 17, workCycle: 1,
    progress: { sha: fixture.candidateSha, reason: 'Own result, independent decisions pending', next: 'Reviewer handoff', trigger: 'Review event', evidence: [taskUrl()], slices: [] } });
  runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], text => output.push(text));
  expect(JSON.parse(output[0])).toMatchObject({ status: 'published', ready: false, complete: false });
  expect(JSON.parse(output[0]).next).toContain('review');
  expect(JSON.parse(output[0]).blockers).not.toEqual(expect.arrayContaining([expect.objectContaining({ criterion: expect.stringContaining('stale') })]));
  expect(output[0].trim().split('\n')).toHaveLength(1);
  expect(f.state().progress?.sha).toBe(fixture.candidateSha);
});

it('delivers through mandatory current-table gate, with exact candidate and explicit configured scope', () => {
  f.config.projects.sample.githubReadiness!.taskDefaults!.outcomes[0].source = 'ci';
  const configPath = join(dir, 'factory.yaml'); fs.writeFileSync(configPath, stringify(f.config));
  const args = ['--config', configPath, '--project', 'sample', '--pr', '17', '--issue', '8', '--format', 'json'];
  const output: string[] = [];
  const write = (value: string) => { output.push(value); };
  expect(() => runCli(['--format', 'json', ...args, '--role', 'implementer', '--session', 'builder', 'pr-check'], write)).toThrow('Delivery blocked');
  runCli(['--format', 'json', ...args, '--role', 'implementer', '--session', 'builder', 'pr-check'], write);
  expect(JSON.parse(output.at(-1)!)).toMatchObject({ ready: true, changed: false });
  runCli(['--format', 'json', ...args, '--sha', fixture.candidateSha, '--role', 'implementer', '--session', 'builder', 'task-deliver'], write);
  expect(JSON.parse(output.at(-1)!).ready).toBe(true);
  for (const extras of [[], ['--sha', 'bad']]) expect(() => runCli(['--format', 'json', ...args, ...extras, '--role', 'implementer', '--session', 'builder', 'task-deliver'], write)).toThrow('exact full SHA');
  expect(() => runCli(['--format', 'json', ...args, '--sha', 'b'.repeat(40), '--role', 'implementer', '--session', 'builder', 'task-deliver'], write)).toThrow('Delivery blocked');
  expect(() => runCli(['--format', 'json', ...args, '--contract', 'ci-cache', '--role', 'implementer', '--session', 'builder', 'pr-check'], write)).toThrow('Unknown option');
});

it('uses issue 12 facts for task status and the explicitly selected PR contract', () => {
  const state = canonicalState(12); state.assignment!.scope = ['TASK-RESULT']; f.setState(state);
  const output: string[] = [];
  const write = (value: string) => { output.push(value); };
  const args = ['--config', join(dir, 'config.yaml'), '--project', 'sample', '--format', 'json'];
  runCli(['--format', 'json', ...args, '--issue', '12', 'task-status'], write);
  expect(JSON.parse(output.at(-1)!).decisions.map((item: { scope: string }) => item.scope)).toContain('TASK-REVIEW');
  expect(() => runCli(['--format', 'json', ...args, '--pr', '17', '--sha', fixture.candidateSha, '--issue', '12', '--role', 'implementer', '--session', 'builder', 'pr-check'], write)).toThrow('Delivery blocked');
  expect(f.pull.body).toContain('TASK-RESULT');
  expect(f.pull.body).toContain(taskUrl(12));
  expect(f.pull.body).not.toContain('P8-OUTPUT');
});

it('supports guarded prose input through the publisher CLI and rejects incomplete/invalid guards', () => {
  const args = ['--config', join(dir, 'config.yaml'), '--project', 'sample', '--pr', '17', '--issue', '8', '--format', 'json'];
  const write = vi.fn<(value: string) => void>();
  const prose = join(dir, 'prose.md'); fs.writeFileSync(prose, 'Concise owner/stop/next. Evidence: '+taskUrl());
  const hash = prStatus(readinessForIssue(f.config.projects.sample.githubReadiness!, 8), observePr(readinessForIssue(f.config.projects.sample.githubReadiness!, 8), 17)).bodyHash;
  expect(() => runCli(['--format', 'json', ...args, '--prose-file', prose, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write)).toThrow('both');
  expect(() => runCli(['--format', 'json', ...args, '--expected-body-hash', hash, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write)).toThrow('both');
  expect(() => runCli(['--format', 'json', ...args, '--prose-file', prose, '--expected-body-hash', 'bad', '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write)).toThrow('SHA-256');
  runCli(['--format', 'json', ...args, '--prose-file', prose, '--expected-body-hash', hash, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
  expect(JSON.parse(write.mock.calls[0][0]).changed).toBe(true);
});

it('scopes ordinary PR render, publication and delivery to ISSUE without a new contract or pilot fallback', () => {
  const issue = { ...f.issues.get(18)!, number: 29, html_url: taskUrl(29), body: '## Outcome and problem\n\nOrdinary task requirements.\n' };
  f.issues.set(29, issue);
  const args = ['--config', join(dir, 'config.yaml'), '--project', 'sample', '--pr', '17', '--issue', '29', '--format', 'json'];
  const output: string[] = [];
  const write = (text: string) => { output.push(text); };
  runCli(['--format', 'json', ...args, 'pr-status'], write);
  const status = JSON.parse(output.pop()!);
  expect(status.owner).toContain('Unknown');
  expect(status.rows.map((row: { id: string }) => row.id)).toEqual(['TASK-RESULT', 'TASK-CHECK', 'TASK-REVIEW', 'TASK-ACCEPTANCE']);
  expect(status.rows[0].verdict).toBe('unknown');
  expect(f.calls.some(call => call.endpoint.endsWith('/issues/8'))).toBe(false);
  expect(f.calls.some(call => call.patch)).toBe(false);
  const human = f.pull.body;
  runCli(['--format', 'json', ...args, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
  expect(JSON.parse(output.pop()!).changed).toBe(true);
  expect(f.pull.body.startsWith(human)).toBe(true);
  expect(f.pull.body).toContain(taskUrl(29));
  expect(f.pull.body).not.toContain('P8-');
  runCli(['--format', 'json', ...args, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
  expect(JSON.parse(output.pop()!).changed).toBe(false);
  for (const command of ['pr-check', 'task-deliver']) {
    expect(() => runCli(['--format', 'json', ...args, '--sha', fixture.candidateSha, '--role', 'implementer', '--session', 'builder', command], write)).toThrow('Delivery blocked');
    expect(JSON.parse(output.pop()!).ready).toBe(false);
  }
  expect(() => runCli(['--format', 'json', ...args, '--contract', 'ci-cache', '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write)).toThrow('Unknown option');
  expect(() => runCli(args.filter(value => value !== '--issue' && value !== '29').concat('pr-status'), write)).toThrow('explicit ISSUE');
  for (const value of ['0', '9007199254740992', 'bad']) expect(() => runCli(['--format', 'json', ...args, '--issue', value, 'pr-status'], write)).toThrow('positive safe integer');
});

it('rejects failed publication with a retry instruction and retains the result', () => {
  f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw new Error('gh: Bad Gateway (HTTP 502) secret-token'); });
  const file = request({ projectId: 'sample', issue: 8, expectedVersion: 1, requestId: 'cli-publication-failure', action: 'progress', pr: 17, workCycle: 1,
    progress: { sha: fixture.candidateSha, reason: 'Result', next: 'Review', trigger: 'Reply', evidence: [taskUrl()], slices: [] } });
  expect(() => runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], vi.fn())).toThrow('Retry the same command with requestId=cli-publication-failure');
  expect(() => runCli(['--format', 'json', ...startup(), '--input-file', file, 'github-call', 'github.update'], vi.fn())).toThrow('GitHub API error (HTTP 502)');
  const write = vi.fn();
  runCli(['--format', 'json', '--config', join(dir, 'config.yaml'), '--project', 'sample', '--issue', '8', '--format', 'json', 'task-status'], write);
  expect(JSON.parse(write.mock.calls[0][0]).publication[0].error).toBe('GitHub API error (HTTP 502)');
  expect(write.mock.calls[0][0]).not.toContain('secret-token');
  expect(f.state().progress?.sha).toBe(fixture.candidateSha);
});

it('renders write and guarded gate results in text using synthetic owned GitHub state', () => {
  const file = request({ projectId: 'sample', issue: 8, requestId: 'text-reconcile', expectedVersion: 1, action: 'reconcile' });
  const outputs: string[] = [];
  const write = (value: string) => outputs.push(value);
  runCli([...startup(), '--input-file', file, 'github-call', 'github.update'], write);
  expect(outputs.pop()).toContain('task-update recorded');
  const args = ['--config', join(dir, 'config.yaml'), '--project', 'sample', '--pr', '17', '--issue', '8'];
  for (const command of ['pr-check', 'task-deliver']) {
    expect(() => runCli([...args, '--sha', fixture.candidateSha, '--role', 'implementer', '--session', 'builder', command], write)).toThrow('Delivery blocked');
    expect(outputs.pop()).toContain(`${command} ❔ blocked`);
  }
  runCli([...args, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
  expect(outputs.pop()).toContain('pr-status-update');
  const state = f.state();
  state.decisionAssignments.push({ id: 'text-review', role: 'reviewer', owner: 'independent', sessionId: 'reviewer', reference: taskUrl(), scope: ['SCOPE'], workCycle: 1, at: state.updatedAt, active: true });
  f.setState(state);
  const decision = request({ projectId: 'sample', issue: 8, requestId: 'text-verdict', expectedVersion: state.version, action: 'record', assignmentId: 'text-review', purpose: 'review', pr: 17, sha: fixture.candidateSha, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [taskUrl()], reason: 'Independent synthetic proof' });
  runCli(['--config', join(dir, 'config.yaml'), '--project', 'sample', '--role', 'reviewer', '--session', 'reviewer', '--input-file', decision, 'github-call', 'github.decision'], write);
  expect(outputs.pop()).toContain('task-decision');
});

it.each(['pr-status-update', 'pr-check', 'task-deliver'])('requires trusted startup identity before %s reads or writes', command => {
  const args = ['--config', join(dir, 'config.yaml'), '--project', 'sample', '--pr', '17', '--issue', '8'];
  for (const identity of [[], ['--role', 'implementer'], ['--session', 'builder'], ['--role', ' ', '--session', 'builder'], ['--role', 'implementer', '--session', ' ']]) {
    expect(() => runCli([...args, ...identity, command], vi.fn())).toThrow(`make ${command} PROJECT=sample ROLE=<role> SESSION=<thread> PR=17 ISSUE=8`);
  }
  expect(() => runCli([command], vi.fn())).toThrow(`make ${command} PROJECT=<project> ROLE=<role> SESSION=<thread> PR=<pr> ISSUE=<issue>`);
  expect(() => runCli([...args, ...(command === 'task-deliver' ? ['--sha', fixture.candidateSha] : []), '--role', 'observer', '--session', 'observer', command], vi.fn())).toThrow('Forbidden: github.update');
  expect(f.calls).toEqual([]);
});

it.each(['pr-status-update', 'pr-check', 'task-deliver'])('refuses %s before publication while another actor is unfinished', command => {
  const state = f.state();
  state.requests.push(commandReceipt(fixture.actors.reviewer, { verb: 'review', issue: 8, pr: 17, head: fixture.candidateSha, alias: 'reviewer-8', recovery: 'Repeat review' }, {}, state.updatedAt));
  f.setState(state);
  const output = vi.fn();
  expect(() => runCli([...startup(), '--pr', '17', '--issue', '8', ...(command === 'pr-status-update' ? [] : ['--sha', fixture.candidateSha]), command], output)).toThrow('wait for reviewer-8 review');
  expect(output).not.toHaveBeenCalled();
  expect(f.calls.some(c => c.patch)).toBe(false);
});

it.each(['pr-status-update', 'pr-check', 'task-deliver'])('refuses %s when a writer starts after initial admission', command => {
  let issueReads = 0;
  f.hook((endpoint, patch) => {
    if (patch || !endpoint.endsWith('/issues/8')) return;
    issueReads++;
    if (issueReads !== 2) return;
    const state = f.state();
    state.requests.push(commandReceipt(fixture.actors.reviewer, { verb: 'review', issue: 8, pr: 17, head: fixture.candidateSha, alias: 'reviewer-8', recovery: 'Repeat review' }, {}, state.updatedAt));
    f.setState(state);
  });
  expect(() => runCli([...startup(), '--pr', '17', '--issue', '8', ...(command === 'pr-status-update' ? [] : ['--sha', fixture.candidateSha]), command], vi.fn())).toThrow('wait for reviewer-8 review');
  expect(f.calls.some(c => c.patch)).toBe(false);
});

it('preserves unexpected failures inside the JSON parser', () => {
  const input = request({ projectId: 'sample' });
  const source = fs.readFileSync(input, 'utf8');
  const failure = new TypeError('Unexpected parser failure');
  const parse = JSON.parse;
  const mocked = vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) => {
    if (text === source) throw failure;
    return parse(text, reviver);
  });
  try {
    expect(() => runCli([...startup(), '--input-file', input, 'github-call', 'github.update'], vi.fn())).toThrow(failure);
  } finally { mocked.mockRestore(); }
});

it('integrates count, full+json reads, immediate downloads and JSON without signed URLs into task-status', async () => {

    Object.assign(f.issues.get(8)!, { body_html: '<img src="https://example.com/body.png">', user: { login: 'body-author' }, created_at: '2026-11-12T00:00:00Z' });
    f.comments.set(8, [{ ...recorded.comments[0], body: '', html_url: 'https://github.com/example/repo/issues/8#issuecomment-1' }]);
    const config = join(dir, 'config.yaml'); fs.writeFileSync(config, stringify(f.config));
    const args = ['--config', config, '--project', 'sample', '--issue', '8', 'task-status'];
    const output = vi.fn();
    runCli(args, output);
    expect(output.mock.calls[0][0]).toContain('attachments: 2');
    expect(vi.mocked(execFileSync).mock.calls.filter(call => String(call[1]?.[1]).includes('/issues/8')).every(call => call[1]?.includes('Accept: application/vnd.github.full+json'))).toBe(true);
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response('PNG', { headers: { 'content-type': 'image/png' } })));
    await runCli([...args, '--attachments', join(dir, 'images'), '--format', 'json'], output);
    const result = JSON.parse(output.mock.calls[1][0]);
    expect(result.attachments.count).toBe(2);
    expect(result.attachments.files).toHaveLength(2);
    expect(output.mock.calls[1][0]).not.toContain('jwt=');
    await runCli([...args, '--attachments', join(dir, 'images')], output);
    expect(output.mock.calls[2][0]).toContain('comment 6828290802');
    expect(f.calls.some(call => call.patch)).toBe(false);
    Object.assign(f.issues.get(8)!, { body_html: null }); f.comments.clear();
    runCli(args, output);
    expect(output.mock.calls[3][0]).toContain('attachments: 0');
    runCli([...args, '--format', 'json'], output);
    expect(JSON.parse(output.mock.calls[4][0]).attachments).toEqual({ count: 0, files: [] });
});
