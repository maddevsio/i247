import { nativeGithubFixture } from '../fixtures/native-github-fixture.js';
import { setNativePriority } from '../fixtures/native-fixture.js';
import * as configFile from '../../src/config/config-file.js';
import { runCli } from '../../src/cli/cli.js';
import { execFileSync } from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { dispatchCi } from '../../src/ci/queue-ci.js';
import { queuedPriorityRuns, admitCiDispatch } from '../../src/ci/ci-priority.js';
import * as ci from '../../src/ci/ci.js';
import { configuration, nativeCiEvidence, candidateSha } from '../fixtures/fixture.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let config: ReturnType<typeof configuration>;
let total: number;
let status: string;
let requests: string[];
let peers: boolean;
let closingRoot: string;
let native: ReturnType<typeof nativeGithubFixture>;
const missing = () => ({ ...nativeCiEvidence(), status: 'no-run' as const, run: null, pr: '17' });
beforeEach(() => {
  config = configuration(); total = 5; status = 'queued'; requests = []; peers = false; closingRoot = '#';
  config.projects.example.priorities = [{ name: 'critical', ciPrecedence: true }, 'high'];
  native = nativeGithubFixture('maddevsio/i247');
  for (const number of [1,2,3,4,5,6]) native.add(number);
  setNativePriority(native.issues.get(1)!, 'Urgent'); setNativePriority(native.issues.get(2)!, 'High');
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue(nativeCiEvidence());
  vi.mocked(execFileSync).mockImplementation((_command, args, options) => {
    const endpoint = String(args![1]); requests.push(endpoint);
    if (endpoint === 'graphql') { const request = JSON.parse(String(options?.input)); return JSON.stringify({ data: native.respond(request.query, request.variables) }); }
    if (endpoint.includes('/issues?')) return JSON.stringify([...(peers ? [{ number: 5, labels: [{ name: 'priority:critical' }] }, { number: 6, labels: [{ name: 'priority:custom' }] }] : []),{ number: 1, labels: [{ name: 'priority:critical' }] }, { number: 2, labels: [{ name: 'priority:high' }] }, { number: 3, labels: [] }, { number: 4, labels: [] }, { number: 99, labels: [], pull_request: {} }]);
    if (endpoint.includes('/pulls?')) return JSON.stringify([...(peers ? [{ number: 21, body: 'Closes #5', head: { ref: 'peer', sha: candidateSha } }, { number: 22, body: 'Closes #6', head: { ref: 'custom', sha: candidateSha } }] : []),{ number: 17, body: `Closes ${closingRoot}1`, head: { ref: 'critical', sha: candidateSha } }, { number: 18, body: `Fixes ${closingRoot}2`, head: { ref: 'ordinary', sha: candidateSha } }, { number: 19, body: null, head: { ref: 'unknown', sha: candidateSha } }, { number: 20, body: 'Closes #3, fixes #4', head: { ref: 'ambiguous', sha: candidateSha } }]);
    return JSON.stringify({ total_count: total, workflow_runs: ['critical', 'ordinary', 'unknown', 'ambiguous', 'missing'].map((head_branch, index) => ({ id: index + 1, head_branch, head_sha: candidateSha, status })) });
  });
});
it('lists only received queued ordinary runs and notes count mismatches', () => {
  expect(queuedPriorityRuns(config, 'example', 17)).toEqual([2]);
  status = 'in_progress'; expect(queuedPriorityRuns(config, 'example', 17)).toEqual([]);
  status = 'queued'; total = 6;
  const note = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  expect(queuedPriorityRuns(config, 'example', 17)).toEqual([2]);
  expect(note).toHaveBeenCalledWith(expect.stringContaining('count/list mismatch (reported 6, received 5)'));
});
it('admits critical peers and dispatches ordinary work with a notice when critical CI is missing', () => {
  expect(admitCiDispatch(config, 'example', 17)).toBe(true);
  vi.mocked(ci.ciSnapshot).mockReturnValue(missing());
  const note = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const temp = temporaryDirectory('ci-priority-');
  config.projects.example.root = temp.path;
  try {
    expect(dispatchCi(config, 'example', 18, candidateSha, 'ordinary', missing()).status).toBe('no-run');
    expect(execFileSync).toHaveBeenCalledWith('gh', expect.arrayContaining(['workflow', 'run', 'check.yml']), expect.any(Object));
    expect(note).toHaveBeenCalledWith('critical #1 has no current run; consider it first\n');
  } finally { temp.remove(); }
  note.mockClear();
  vi.mocked(ci.ciSnapshot).mockReturnValue(nativeCiEvidence());
  expect(admitCiDispatch(config, 'example', 18)).toBe(false);
  expect(admitCiDispatch(config, 'example', 99)).toBe(false);
  expect(note).not.toHaveBeenCalled();
  config.projects.example.priorities = ['critical'];
  expect(admitCiDispatch(config, 'example', 18)).toBe(false);
  expect(requests.every(endpoint => !endpoint.includes('/cancel'))).toBe(true);
});

it('exposes the shared dispatch without a wait through CLI text and JSON', () => {
  const loader = vi.spyOn(configFile, 'loadConfig').mockReturnValue(config);
  vi.mocked(ci.ciSnapshot).mockReturnValue(nativeCiEvidence());
  const args = ['ci-dispatch', '--config', 'fixture.yaml', '--project', 'example', '--sha', candidateSha, '--pr', '17', '--ref', 'critical'];
  try {
    const output: string[] = [];
    runCli(args, text => output.push(text));
    expect(output[0]).toContain('next: i247 ci-status');
    runCli([...args, '--format', 'json'], text => output.push(text));
    expect(JSON.parse(output[1]).status).toBe('success');
    for (const invalid of [args.concat('extra'), args.concat('--role', 'implementer'), ...['--config', '--project', '--pr', '--sha', '--ref'].map(flag => args.filter((_, index) => index !== args.indexOf(flag) && index !== args.indexOf(flag) + 1))]) expect(() => runCli(invalid, () => {})).toThrow('requires');
    expect(() => runCli(args.map(value => value === 'example' ? 'absent' : value), () => {})).toThrow('Unknown project');
  } finally { loader.mockRestore(); }
});

it('prints notices in priority rank and issue order while allowing dispatch', () => {
  peers = true; setNativePriority(native.issues.get(5)!, 'Urgent'); setNativePriority(native.issues.get(6)!, 'Custom');
  config.projects.example.priorities = [{ name: 'critical', rank: 100, ciPrecedence: true }, { name: 'custom', option: 'Custom', rank: 90, ciPrecedence: true }, 'high'];
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce(nativeCiEvidence()).mockReturnValue(missing());
  const note = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  expect(admitCiDispatch(config, 'example', 18)).toBe(false);
  expect(note.mock.calls).toEqual([
    ['critical #5 has no current run; consider it first\n'],
    ['custom #6 has no current run; consider it first\n'],
  ]);
  expect(admitCiDispatch(config, 'example', 21)).toBe(true);
});

it('applies precedence only at configured saturation and never when disabled', () => {
  config.projects.example.ci = { runners: 2, precedence: 'cancel-when-saturated', staleQueuedMinutes: 60, localCheck: 'quick' };
  vi.mocked(ci.ciSnapshot).mockReturnValue(missing());
  const previous = vi.mocked(execFileSync).getMockImplementation()!;
  let queued = 0; let running = 1; let complete = true;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    const endpoint = String(args![1]);
    if (endpoint.includes('/actions/workflows/')) {
      const count = endpoint.includes('status=queued') ? queued : running;
      return JSON.stringify({ total_count: count + (complete ? 0 : 1), workflow_runs: Array.from({ length: count }, (_, id) => ({ id: id + (endpoint.includes('status=queued') ? 0 : 100) })) });
    }
    return previous(command, args, options);
  });
  expect(admitCiDispatch(config, 'example', 17)).toBe(false);
  expect(admitCiDispatch(config, 'example', 18)).toBe(false);
  queued = 1;
  expect(admitCiDispatch(config, 'example', 17)).toBe(true);
  expect(admitCiDispatch(config, 'example', 18)).toBe(false);
  running = 0;
  expect(admitCiDispatch(config, 'example', 18)).toBe(false);
  complete = false;
  expect(admitCiDispatch(config, 'example', 18)).toBe(false);
  config.projects.example.ci.precedence = 'never';
  expect(admitCiDispatch(config, 'example', 18)).toBe(false);
});

it('preserves precedence and cancellation discovery for old closing URLs and rejects unrelated repositories', () => {
  closingRoot = 'https://github.com/maddevsio/project-24-7/issues/';
  expect(admitCiDispatch(config, 'example', 17)).toBe(true);
  expect(queuedPriorityRuns(config, 'example', 17)).toEqual([2]);
  vi.mocked(ci.ciSnapshot).mockReturnValue(missing());
  expect(admitCiDispatch(config, 'example', 18)).toBe(false);
  closingRoot = 'https://github.com/other/project-24-7/issues/';
  vi.mocked(ci.ciSnapshot).mockClear();
  expect(admitCiDispatch(config, 'example', 17)).toBe(false);
  expect(queuedPriorityRuns(config, 'example', 17)).toEqual([]);
  expect(ci.ciSnapshot).not.toHaveBeenCalled();
});

it('does not count a run twice when it moves from queued to in-progress between reads', () => {
  config.projects.example.ci.runners = 2;
  config.projects.example.ci.precedence = 'cancel-when-saturated';
  vi.mocked(ci.ciSnapshot).mockReturnValue(missing());
  vi.mocked(execFileSync).mockReturnValue(JSON.stringify({ total_count: 1, workflow_runs: [{ id: 43 }] }));
  expect(admitCiDispatch(config, 'example', 17)).toBe(false);
  expect(admitCiDispatch(config, 'example', 18)).toBe(false);
  expect(execFileSync).toHaveBeenCalledTimes(4);
});

it('gives saturated delivery candidates precedence independently of task priority', () => {
  config.projects.example.ci.precedence = 'cancel-when-saturated';
  config.projects.example.ci.runners = 2;
  expect(admitCiDispatch(config, 'example', 18, 'candidate')).toBe(true);
  expect(queuedPriorityRuns(config, 'example', 99, true)).toEqual([1, 2]);
  config.projects.example.ci.precedence = 'never';
  expect(admitCiDispatch(config, 'example', 18, 'candidate')).toBe(false);
});

it('identifies main-dispatched ordinary PR tuples and protects delivery and main pushes', () => {
  const original = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (!String(args![1]).includes('/runs?')) return original(command, args, options);
    const title = `PR #18 · merge ccccccc · head ${candidateSha.slice(0, 7)} · base bbbbbbb · Checks · ordinary`;
    return JSON.stringify({ total_count: 4, workflow_runs: [
      { id: 1, event: 'workflow_dispatch', head_branch: 'main', head_sha: 'base', display_title: title, status: 'queued' },
      { id: 2, event: 'workflow_dispatch', head_branch: 'main', head_sha: 'base', display_title: title.replace(' · ordinary', ' · delivery'), status: 'queued' },
      { id: 3, event: 'push', head_branch: 'ordinary', head_sha: candidateSha, status: 'queued' },
      { id: 4, event: 'workflow_dispatch', head_branch: 'ordinary', head_sha: candidateSha, status: 'in_progress' },
    ] });
  });
  expect(queuedPriorityRuns(config, 'example', 17, true)).toEqual([1]);
});

it.each([false, true])('keeps explicit candidate dispatch until runner start; quiet=%s', async quiet => {
  vi.useFakeTimers();
  const loader = vi.spyOn(configFile, 'loadConfig').mockReturnValue(config);
  const green = nativeCiEvidence();
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce({ ...green, status: 'pending', run: { ...green.run, status: 'queued' } })
    .mockReturnValue({ ...green, status: 'pending', jobs: green.jobs.map(job => ({ ...job, status: 'in_progress' })) });
  const output: string[] = [];
  config.projects.example.ci.precedence = 'never';
  try {
    const waiting = runCli(['ci-dispatch', '--config', 'fixture.yaml', '--project', 'example', '--sha', candidateSha, '--pr', '17', '--ref', 'critical', '--lane', 'candidate', ...(quiet ? ['--quiet'] : [])], value => output.push(value));
    expect(output).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(config.projects.example.policy.ciWaitInitialMs);
    await waiting;
    expect(output[0]).toContain('CI request observed: pending');
  } finally { loader.mockRestore(); vi.useRealTimers(); }
});
