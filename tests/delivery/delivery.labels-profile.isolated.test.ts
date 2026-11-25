import { add, queueState, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import * as priority from '../../src/ci/ci-priority.js';
import { mergeResultTitle } from '../../src/ci/ci-merge-result.js';
import { withGithubCommand } from '../../src/github/github-accounting.js';
import { githubProgressCounters } from '../../src/github/github-progress.js';
import { withPhaseProgress } from '../../src/platform/command-progress.js';
import { deliverWithCi } from '../../src/task/task-delivery-ci.js';
import { batchTransport } from '../fixtures/delivery-batch-fixture.js';
import { actors, candidateSha, mergeCheckSteps, nativeCiEvidence } from '../fixtures/fixture.js';

const merge = 'c'.repeat(40);
const requestMs = 100;
const workflow = readFileSync(new URL('../../.github/workflows/check.yml', import.meta.url)).toString('base64');

function profileTransport(missing: boolean) {
  batchTransport();
  vi.mocked(ci.ciSnapshot).mockRestore();
  vi.mocked(priority.cancelPriorityRuns).mockRestore();
  queueState.config.tasks.driver = 'labels';
  queueState.config.ci.precedence = 'always';
  add(1, ['type:Task']);
  add(2, ['type:Task']);
  const pull = queueState.pulls.get(1)!;
  pull.merge_commit_sha = merge;
  const base = queueState.liveBase;
  const native = nativeCiEvidence();
  const title = mergeResultTitle('1', merge, candidateSha, base, false);
  const run = { ...native.run, event: 'workflow_dispatch', display_title: title, head_sha: base, head_branch: 'main' };
  const jobs = native.jobs.map(job => ({ ...job, head_sha: base,
    steps: [{ name: 'Verify candidate identity · ' + title, status: 'completed', conclusion: 'success' }, ...mergeCheckSteps()] }));
  const requests = () => vi.mocked(execFileSync).mock.calls.length + vi.mocked(spawnSync).mock.calls.length;
  const clock = () => Date.now() + requests() * requestMs;
  const mark = () => ({ at: clock(), calls: requests() });
  const events: { dispatch?: ReturnType<typeof mark>; green?: ReturnType<typeof mark> } = {};
  const issueRows = [...queueState.issues.values()].map(issue => Object.assign(issue, { node_id: 'issue-' + issue.number }));
  const peers = Array.from({ length: 99 }, (_, index) => ({ ...issueRows[1], number: index + 3, body: '', node_id: 'issue-' + (index + 3), html_url: 'https://github.com/maddevsio/i247/issues/' + (index + 3), state: 'closed' }));
  const read = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    const endpoint = String(args?.[1]);
    if (args?.[0] === 'workflow') events.dispatch = mark();
    if (endpoint.includes('/issues?state=all')) return JSON.stringify(endpoint.endsWith('page=1') ? [...issueRows, ...peers].slice(0, 100) : peers.slice(-1));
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

it.each([false, true])('profiles labels delivery with missing CI=%s', async missing => {
  const profile = profileTransport(missing);
  const waits = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const lines: string[] = [];
  await withQueueRoot(async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(0);
    queueState.config.delivery.queue.ciPollIntervalMs = 3000;
    const start = profile.mark();
    const pending = withGithubCommand(async () => {
      const result = await withPhaseProgress('deliver', () =>
        deliverWithCi(queueState.config, actors.coordinator, { command: 'deliver', projectId: 'example', issue: 1, pr: 1 }),
      { clock: profile.clock, counters: githubProgressCounters, write: message => lines.push(message) });
      expect(result).toMatchObject({ merged: true, closed: true, verification: { status: 'matched' } });
    });
    await Promise.all([vi.runAllTimersAsync(), pending]);
    expect(profile.events.green).toBeDefined();
    const { dispatch, green } = profile.events;
    expect(dispatch !== undefined).toBe(missing);
    expect(Date.now()).toBe(missing ? 3000 : 0);
    expect(lines.some(line => line.includes('waiting on CI run discovery'))).toBe(missing);
    expect(waits.mock.calls.some(([line]) => String(line).includes('CI run 42'))).toBe(true);
    expect(lines).toContain('deliver: issue-close 0.2s; calls 2, writes 1, points unknown\n');
    const end = profile.mark();
    console.info({
      preDispatch: dispatch && { ms: dispatch.at - start.at - requestMs, calls: dispatch.calls - start.calls - 1 },
      throughGreen: { ms: green!.at - start.at, calls: green!.calls - start.calls },
      postGreen: { ms: end.at - green!.at, calls: end.calls - green!.calls },
      ciWaitMs: Date.now(), phases: lines.map(line => line.trim()),
    });
  });
});
