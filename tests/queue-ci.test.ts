import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { queueCi } from '../src/queue-ci.js';
import * as ci from '../src/ci.js';
import { GithubRateLimit } from '../src/github-process.js';
import { configuration, nativeCiEvidence, candidateSha } from './fixture.js';
import { temporaryDirectory } from './temp-directory.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('node:fs', async original => ({ ...await original<typeof fs>(), writeFileSync: vi.fn() }));
const actualFs = await vi.importActual<typeof fs>('node:fs');
let temp: ReturnType<typeof temporaryDirectory>;
let config: ReturnType<typeof configuration>;
const green = nativeCiEvidence();
const missing = { ...green, status: 'no-run' as const, run: null };
const run = (ref = 'feature') => queueCi(config, 'sample', 17, candidateSha, ref);
const intents = () => fs.readdirSync(temp.path + '/.state/delivery-queue');
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(green.observed_at));
  temp = temporaryDirectory('queue-ci-'); config = configuration(); config.projects.sample.root = temp.path;
  Object.assign(config.projects.sample.deliveryQueue, { ciPollIntervalMs: 100, ciWaitTimeoutMs: 250 });
  vi.mocked(fs.writeFileSync).mockImplementation(actualFs.writeFileSync);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue(green);
  vi.mocked(execFileSync).mockReset().mockImplementation(() => {
    expect(intents()).toHaveLength(1);
    const intent = JSON.parse(fs.readFileSync(temp.path + '/.state/delivery-queue/' + intents()[0], 'utf8'));
    expect(intent).toMatchObject({ sha: candidateSha, pr: 17, ref: 'feature' });
    return '';
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); temp.remove(); });
it('retains intent before one dispatch, polls only at the configured interval and pins the discovered run', async () => {
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce(missing).mockReturnValueOnce({ ...green, status: 'pending' }).mockReturnValue(green);
  const waiting = run();
  expect(execFileSync).toHaveBeenCalledTimes(1); expect(ci.ciSnapshot).toHaveBeenCalledTimes(1);
  expect(vi.mocked(execFileSync).mock.calls[0][1]).toEqual(['workflow', 'run', 'check.yml', '--repo', 'maddevsio/project-24-7', '--ref', 'feature', '--field', `expected_sha=${candidateSha}`, '--field', 'candidate_short_sha=aaaaaaa', '--field', 'candidate_ref=feature', '--field', 'candidate_pr=17']);
  await vi.advanceTimersByTimeAsync(99); expect(ci.ciSnapshot).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1); expect(ci.ciSnapshot).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(100); expect(await waiting).toEqual(green);
  expect(vi.mocked(ci.ciSnapshot).mock.calls[2][1]).toMatchObject({ run: '42' });
  expect(await run()).toEqual(green); expect(execFileSync).toHaveBeenCalledTimes(1);
});
it('observes a dispatch with an uncertain external outcome without repeating it', async () => {
  vi.mocked(execFileSync).mockImplementation(() => { throw new Error('transport uncertain'); });
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce(missing).mockReturnValue(green);
  const waiting = run(); await vi.advanceTimersByTimeAsync(100);
  expect(await waiting).toEqual(green); expect(execFileSync).toHaveBeenCalledTimes(1);
  expect(await run()).toEqual(green); expect(execFileSync).toHaveBeenCalledTimes(1);
});
it('recovers interruption after persisting intent but before dispatch by observation only and bounds discovery', async () => {
  vi.mocked(ci.ciSnapshot).mockReturnValue(missing);
  vi.mocked(fs.writeFileSync).mockImplementationOnce((path, data, options) => { actualFs.writeFileSync(path, data, options); throw new Error('interrupted'); });
  await expect(run()).rejects.toThrow('interrupted');
  expect(execFileSync).not.toHaveBeenCalled();
  const resumed = run(); await vi.advanceTimersByTimeAsync(250);
  expect(await resumed).toMatchObject({ status: 'unavailable', reason: 'wait_timeout' });
  expect(execFileSync).not.toHaveBeenCalled(); expect(intents()).toHaveLength(1);
});
it('keeps rate-limit errors visible and observes an existing intent on restart', async () => {
  vi.mocked(ci.ciSnapshot).mockReturnValue(missing);
  vi.mocked(execFileSync).mockImplementation(() => { throw new GithubRateLimit('rate limited'); });
  await expect(run()).rejects.toThrow('rate limited');
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce(missing).mockReturnValue(green);
  const resumed = run(); await vi.advanceTimersByTimeAsync(100);
  expect(await resumed).toEqual(green); expect(execFileSync).toHaveBeenCalledTimes(1);
});
it('waits on an existing running check without creating an intent or dispatching', async () => {
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce({ ...green, status: 'pending', run: { ...green.run, status: 'queued' } }).mockReturnValue(green);
  const waiting = run(); await vi.advanceTimersByTimeAsync(100);
  expect(await waiting).toEqual(green); expect(execFileSync).not.toHaveBeenCalled();
  expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('CI queued'));
  expect(fs.existsSync(temp.path + '/.state/delivery-queue')).toBe(false);
});
it.each(['success', 'failure', 'cancelled', 'stale', 'unavailable'] as const)('reuses a terminal %s observation without polling or dispatching', async status => {
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...green, status });
  expect(await run()).toMatchObject({ status });
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(1); expect(execFileSync).not.toHaveBeenCalled();
});
it('leaves missing branch identity for owner reconciliation without polling', async () => {
  vi.mocked(ci.ciSnapshot).mockReturnValue(missing);
  expect(await run('')).toEqual(missing);
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(1); expect(execFileSync).not.toHaveBeenCalled();
});

it('cancels only still-queued ordinary runs before dispatch and preserves intent on failure', async () => {
  config.projects.sample.priorities = [{ name: 'critical', ciPrecedence: true }, 'high'];
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce(missing).mockReturnValue(green);
  const calls: string[] = [];
  vi.mocked(execFileSync).mockImplementation((_command, args) => {
    const endpoint = String(args![1]); calls.push(endpoint);
    if (args![0] === 'workflow' || endpoint.endsWith('/cancel')) expect(intents()).toHaveLength(1);
    if (args![0] === 'workflow') return '';
    if (endpoint.includes('/issues?')) return JSON.stringify([{ number: 8, labels: [{ name: 'priority:high' }] }, { number: 9, labels: [{ name: 'priority:critical' }] }]);
    if (endpoint.includes('/pulls?')) return JSON.stringify([{ number: 18, body: 'Closes #8', head: { ref: 'ordinary', sha: candidateSha } }, { number: 17, body: 'Closes #9', head: { ref: 'feature', sha: candidateSha } }]);
    if (endpoint.includes('/runs?')) return JSON.stringify({ total_count: 2, workflow_runs: [1, 2].map(id => ({ id, head_branch: 'ordinary', head_sha: candidateSha, status: 'queued' })) });
    if (endpoint.endsWith('/cancel')) return '';
    return JSON.stringify({ status: endpoint.endsWith('/1') ? 'queued' : 'in_progress' });
  });
  const waiting = queueCi(config, 'sample', 17, candidateSha, 'feature');
  await vi.advanceTimersByTimeAsync(100); expect(await waiting).toEqual(green);
  expect(calls.filter(call => call.endsWith('/cancel'))).toEqual(['repos/maddevsio/project-24-7/actions/runs/1/cancel']);
  expect(calls.at(-1)).toBe('run');
});
