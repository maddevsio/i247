import { add, edit, queueFacts, queueState } from '../fixtures/delivery-queue-fixture.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import * as priority from '../../src/ci/priority.js';
import { mergeResultTitle } from '../../src/ci/merge-result.js';
import { withGithubCommand } from '../../src/github/accounting.js';
import { githubProgressCounters } from '../../src/github/progress.js';
import { withPhaseProgress } from '../../src/platform/command-progress.js';
import { deliverWithCi } from '../../src/task/delivery-ci.js';
import { batchTransport } from '../fixtures/delivery-batch-fixture.js';
import { actors, candidateSha, mergeCheckSteps, nativeCiEvidence } from '../fixtures/fixture.js';

const merge = 'c'.repeat(40);
const requestMs = 100;
const workflow = readFileSync(new URL('../../.github/workflows/check.yml', import.meta.url)).toString('base64');

function issueInventory(open: number, total: number) {
  for (let number = 1; number <= open; number++) add(number, ['type:Task', ...(number % 2 ? [] : ['priority:high'])], undefined, number === 1);
  const dependency = 1000;
  add(dependency, ['type:Task'], undefined, false);
  const closed = queueState.issues.get(dependency)!;
  closed.state = 'closed';
  queueState.pulls.delete(dependency);
  edit(1, state => {
    state.taskFields = { blockedBy: [{ id: 'issue-' + dependency, number: dependency, url: closed.html_url, state: 'CLOSED' }] };
  });
  const issues = [...queueState.issues.values()].map(issue => Object.assign(issue, { node_id: 'issue-' + issue.number }));
  const peers = Array.from({ length: total - issues.length }, (_, index) => {
    const number = open + index + 1;
    return { ...closed, number, body: '', node_id: 'issue-' + number, html_url: 'https://github.com/maddevsio/i247/issues/' + number };
  });
  return [...issues, ...peers];
}

function profileTransport(missing: boolean, open: number, total: number) {
  batchTransport();
  vi.mocked(ci.ciSnapshot).mockRestore();
  vi.mocked(priority.cancelPriorityRuns).mockRestore();
  queueState.config.tasks.driver = 'labels';
  queueState.config.ci.precedence = 'always';
  const inventory = issueInventory(open, total);
  const issue = queueState.issues.get(1)!;
  queueState.config.policy.taskReadyLabel = 'team:ready';
  issue.labels.push({ name: 'team:ready' }, { name: 'customer' });
  const pull = queueState.pulls.get(1)!;
  pull.merge_commit_sha = merge;
  const base = queueState.liveBase;
  const native = nativeCiEvidence();
  const title = mergeResultTitle('1', merge, candidateSha, base, false);
  const run = { ...native.run, run_attempt: 2, event: 'workflow_dispatch', display_title: title, head_sha: base, head_branch: 'main' };
  const jobs = native.jobs.map(job => ({ ...job, run_attempt: 2, head_sha: base,
    steps: [{ name: 'Verify candidate identity · ' + title, status: 'completed', conclusion: 'success' }, ...mergeCheckSteps()] }));
  const requests = () => vi.mocked(execFileSync).mock.calls.length + vi.mocked(spawnSync).mock.calls.length;
  const clock = () => Date.now() + requests() * requestMs;
  const mark = () => ({ at: clock(), calls: requests() });
  const events: { dispatch?: ReturnType<typeof mark>; green?: ReturnType<typeof mark> } = {};
  const read = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    const endpoint = String(args?.[1]);
    if (endpoint.endsWith('/issues/1/labels/team%3Aready') && args?.includes('DELETE')) {
      expect(issue.state).toBe('closed');
      issue.labels = issue.labels.filter(label => label.name !== 'team:ready');
      return '';
    }
    if (args?.[0] === 'workflow') events.dispatch = mark();
    const page = /\/issues\?state=all&per_page=100&page=(\d+)$/.exec(endpoint);
    if (page) return JSON.stringify(inventory.slice((Number(page[1]) - 1) * 100, Number(page[1]) * 100));
    if (endpoint.includes('/pulls?state=open')) return JSON.stringify([...queueState.pulls.values()]);
    if (endpoint.includes('/runs?status=queued')) return JSON.stringify({ total_count: 0, workflow_runs: [] });
    return read(command, args, options);
  });
  vi.mocked(spawnSync).mockImplementation((_command, args) => {
    const endpoint = String(args?.[3]);
    const available = !missing || events.dispatch !== undefined;
    const response = () => {
      if (endpoint.includes('/contents/')) return { content: workflow };
      if (endpoint.endsWith('/pulls/1')) return pull;
      if (endpoint === 'repos/maddevsio/i247') return { default_branch: 'main' };
      if (endpoint.endsWith('/branches/main')) return { commit: { sha: base } };
      if (endpoint.endsWith('/commits/' + merge)) return { sha: merge, parents: [{ sha: base }, { sha: candidateSha }] };
      if (endpoint.includes('/matching-refs/')) return [];
      if (endpoint.includes('/runs?')) return { total_count: available ? 1 : 0, workflow_runs: available ? [run] : [] };
      if (endpoint.endsWith('/runs/42')) return run;
      if (endpoint.includes('/jobs?') && available) {
        events.green ??= mark();
        return { total_count: jobs.length, jobs };
      }
      throw new Error('Unexpected Actions endpoint ' + endpoint);
    };
    return { stdout: JSON.stringify(response()), stderr: '', status: 0, pid: 1, output: [], signal: null };
  });
  return { events, clock, mark };
}

it.each([
  { missing: false, open: 2, total: 12 },
  { missing: true, open: 2, total: 12 },
  { missing: false, open: 20, total: 205 },
  { missing: true, open: 20, total: 205 },
])('profiles labels delivery: missing CI=$missing, open=$open, inventory=$total', async ({ missing, open, total }) => {
  const profile = profileTransport(missing, open, total);
  const waits = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const lines: string[] = [];
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(0);
  queueState.config.delivery.queue.ciPollIntervalMs = 3000;
  const start = profile.mark();
  const pending = withGithubCommand(async () => {
    const result = await withPhaseProgress('deliver', () =>
      deliverWithCi(queueState.config, actors.coordinator, { command: 'deliver', projectId: 'example', issue: 1, pr: 1 }),
    { clock: profile.clock, counters: githubProgressCounters, write: message => lines.push(message) });
    expect(result).toMatchObject({ merged: true, closed: true, refreshError: null, verification: { status: 'matched' } });
    expect(queueFacts(1)?.deliveryVerification?.ci).toEqual({ run: 42, attempt: 2 });
    expect(queueState.issues.get(1)!.labels.map(label => label.name)).toEqual(['type:Task', 'customer']);
  });
  await Promise.all([vi.runAllTimersAsync(), pending]);
  expect(profile.events.green).toBeDefined();
  const { dispatch, green } = profile.events;
  expect(dispatch !== undefined).toBe(missing);
  expect(Date.now()).toBe(missing ? 3000 : 0);
  expect(lines.some(line => line.includes('waiting on CI run discovery'))).toBe(missing);
  expect(waits.mock.calls.some(([line]) => String(line).includes('CI run 42'))).toBe(true);
  const precedence = lines.filter(line => line.startsWith('deliver: precedence cancellation') && !line.includes('started'));
  const precedenceReads = Math.ceil(total / 100) + 2;
  expect(precedence).toEqual(missing
    ? [`deliver: precedence cancellation ${(precedenceReads * requestMs / 1000).toFixed(1)}s; calls ${precedenceReads}, writes 0, points 0\n`]
    : []);
  const end = profile.mark();
  console.info({
    preDispatch: dispatch && { ms: dispatch.at - start.at - requestMs, calls: dispatch.calls - start.calls - 1 },
    throughGreen: { ms: green!.at - start.at, calls: green!.calls - start.calls },
    postGreen: { ms: end.at - green!.at, calls: end.calls - green!.calls },
    ciWaitMs: Date.now(), phases: lines.map(line => line.trim()),
  });
});
