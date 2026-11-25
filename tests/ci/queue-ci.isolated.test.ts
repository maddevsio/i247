import { readJsonMapping } from '../fixtures/input/json-mapping.js';
import * as contract from '../../src/ci/ci-dispatch-contract.js';
import * as artifacts from '../../src/publication/github-merge-result.js';
import { withQuietProgress } from '../../src/platform/command-progress.js';
import { nativeGithubFixture } from '../fixtures/native-github-fixture.js';
import { setNativePriority } from '../fixtures/native-fixture.js';
import * as policy from '../../src/ci/ci-priority.js';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { dispatchCi, queueCi } from '../../src/ci/queue-ci.js';
import * as ci from '../../src/ci/ci.js';
import { GithubRateLimit } from '../../src/github/github-process.js';
import { configuration, nativeCiEvidence, candidateSha } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('node:fs', async original => ({ ...await original<typeof fs>(), writeFileSync: vi.fn() }));
const actualFs = await vi.importActual<typeof fs>('node:fs');
let temp: ReturnType<typeof temporaryDirectory>, config: ReturnType<typeof configuration>;
const green = nativeCiEvidence();
const missing = { ...green, status: 'no-run' as const, run: null };
const run = (ref = 'feature') => queueCi(config, 'example', 17, candidateSha, ref);
const requests = () => vi.mocked(execFileSync).mock.calls.filter(call => call[0] === 'gh');
const intents = () => fs.readdirSync(temp.path + '/.state/delivery-queue');
beforeEach(() => {
  vi.spyOn(policy, 'cancelPriorityRuns').mockImplementation(() => {});
  vi.spyOn(contract, 'dispatchContractGuidance').mockReturnValue(null);
  vi.useFakeTimers(); vi.setSystemTime(new Date(green.observed_at));
  temp = temporaryDirectory('queue-ci-'); config = configuration(); config.root = temp.path; vi.stubEnv('XDG_CACHE_HOME', temp.path);
  Object.assign(config.delivery.queue, { ciPollIntervalMs: 100, ciWaitTimeoutMs: 250 });
  vi.mocked(fs.writeFileSync).mockImplementation(actualFs.writeFileSync);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue(green);
  vi.mocked(execFileSync).mockReset().mockImplementation(command => {
    if (command === 'flock') return '';
    expect(intents().length).toBeGreaterThan(0);
    expect(JSON.parse(fs.readFileSync(temp.path + '/.state/delivery-queue/' + intents()[0], 'utf8'))).toMatchObject({ sha: candidateSha, pr: 17, ref: 'feature' });
    return '';
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); temp.remove(); });
it('retains intent before one dispatch, polls only at the configured interval and pins the discovered run', async () => {
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce(missing).mockReturnValueOnce({ ...green, status: 'pending' }).mockReturnValue(green);
  const waiting = run();
  expect(requests()).toHaveLength(1); expect(ci.ciSnapshot).toHaveBeenCalledTimes(1);
  expect(requests()[0][1]).toEqual(['workflow', 'run', 'check.yml', '--repo', 'maddevsio/i247', '--ref', 'feature', '--field', 'runner_lane=candidate', '--field', `expected_sha=${candidateSha}`, '--field', 'candidate_short_sha=aaaaaaa', '--field', 'candidate_ref=feature', '--field', 'candidate_pr=17']);
  await vi.advanceTimersByTimeAsync(99); expect(ci.ciSnapshot).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1); expect(ci.ciSnapshot).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(100); expect(await waiting).toEqual(green);
  expect(vi.mocked(ci.ciSnapshot).mock.calls[2][1]).toMatchObject({ run: '42' });
  expect(await run()).toEqual(green); expect(requests()).toHaveLength(1);
});
it('observes a dispatch with an uncertain external outcome without repeating it', async () => {
  vi.mocked(execFileSync).mockImplementation(command => { if (command === 'flock') return ''; throw new Error('transport uncertain'); });
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce(missing).mockReturnValue(green);
  await expect(run()).rejects.toThrow('CI dispatch failed: transport uncertain');
  expect(requests()).toHaveLength(1);
  expect(await run()).toEqual(green); expect(requests()).toHaveLength(1);
});
it('recovers cancellation-pending interruption, then bounds uncertain workflow discovery', async () => {
  vi.mocked(ci.ciSnapshot).mockReturnValue(missing);
  let interrupted = false;
  vi.mocked(fs.writeFileSync).mockImplementation((path, data, options) => {
    actualFs.writeFileSync(path, data, options);
    if (interrupted || !String(path).endsWith('.dispatch')) return;

    interrupted = true; throw new Error('interrupted');
  });
  await expect(run()).rejects.toThrow('interrupted');
  expect(intents()).toHaveLength(1);
  expect(JSON.parse(fs.readFileSync(temp.path + '/.state/delivery-queue/' + intents()[0], 'utf8')) as unknown).toHaveProperty('phase', 'cancellation-pending');
  expect(requests()).toHaveLength(0);
  const resumed = run(); await vi.advanceTimersByTimeAsync(250);
  const timedOut = await resumed;
  expect(timedOut).toMatchObject({ status: 'unavailable', reason: 'wait_timeout' });
  const advice = ci.ciNext(timedOut, 'feature', '17');
  expect(advice).toMatchObject({ state: 'unresolved', command: null });
  expect(advice.next).toContain('does not prove a failed or successful dispatch');
  expect(advice.next).toContain('Keep the original dispatch receipt and identity');
  expect(JSON.stringify(advice)).not.toContain('ci-dispatch');
  expect(requests()).toHaveLength(1); expect(intents()).toHaveLength(1);
});

it('keeps rate-limit errors visible and observes an existing intent on restart', async () => {
  vi.mocked(ci.ciSnapshot).mockReturnValue(missing);
  vi.mocked(execFileSync).mockImplementation(command => { if (command === 'flock') return ''; throw new GithubRateLimit('rate limited'); });
  await expect(run()).rejects.toThrow('rate limited');
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce(missing).mockReturnValue(green);
  const resumed = run(); await vi.advanceTimersByTimeAsync(100);
  expect(await resumed).toEqual(green); expect(requests()).toHaveLength(1);
});
it.each([false, true])('waits on an existing check with quiet=%s without dispatching', async quiet => {
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce({ ...green, status: 'pending', run: { ...green.run, status: 'queued' }, jobs: [] }).mockReturnValue(green);
  const waiting = withQuietProgress(quiet, run); await vi.advanceTimersByTimeAsync(100);
  expect(await waiting).toEqual(green); expect(requests()).toHaveLength(0);
  if (quiet) expect(process.stderr.write).not.toHaveBeenCalled();
  else expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('CI queued'));
  expect(fs.existsSync(temp.path + '/.state/delivery-queue')).toBe(false);
});
it.each(['success', 'failure', 'stale', 'unavailable'] as const)('reuses a terminal %s observation without polling or dispatching', async status => {
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...green, status });
  expect(await run()).toMatchObject({ status });
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(1); expect(requests()).toHaveLength(0);
});
it('leaves missing branch identity for owner reconciliation without polling', async () => {
  vi.mocked(ci.ciSnapshot).mockReturnValue(missing);
  expect(await run('')).toEqual(missing);
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(1); expect(requests()).toHaveLength(0);
});

it.each(['ordinary', 'candidate'] as const)('records queued PR displacement and retries after runner admission: %s', async lane => {
  const total = 4;
  let cancelled = false;
  if (lane === 'candidate') config.ci = { ...config.ci, runners: 2, precedence: 'cancel-when-saturated' };
  vi.mocked(policy.cancelPriorityRuns).mockRestore();
  config.priorities = [{ name: 'critical', ciPrecedence: true }, 'high'];
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce(missing).mockReturnValue(green);
  const calls: string[] = [];
  const native = nativeGithubFixture('maddevsio/i247');
  setNativePriority(native.add(8), 'High'); setNativePriority(native.add(9), lane === 'candidate' ? 'High' : 'Urgent');
  vi.mocked(execFileSync).mockImplementation((_command, args, options) => {
    if (_command === 'flock') return '';
    const endpoint = String(args![1]); calls.push(endpoint);
    if (endpoint === 'graphql') { const request = readGithubInput(options, githubGraphqlInputSchema); return JSON.stringify({ data: native.respond(request.query, request.variables) }); }
    if (args![0] === 'workflow' || endpoint.endsWith('/cancel')) expect(intents().filter(name => name.endsWith('.dispatch'))).toHaveLength(1);
    if (args![0] === 'workflow') return '';
    if (endpoint.includes('/issues?')) return JSON.stringify([{ number: 8, labels: [{ name: 'priority:high' }] }, { number: 9, labels: [{ name: 'priority:critical' }] }]);
    if (endpoint.includes('/pulls?')) return JSON.stringify([{ number: 18, body: 'Closes #8', head: { ref: 'ordinary', sha: candidateSha } }, { number: 17, body: 'Closes #9', head: { ref: 'feature', sha: candidateSha } }]);
    if (endpoint.includes('/runs?')) return JSON.stringify({ total_count: total, workflow_runs: [1, 2, 3, 4].map(id => ({ id, head_branch: 'ordinary', head_sha: candidateSha, status: id === 4 ? 'in_progress' : 'queued', event: id === 3 ? 'push' : 'workflow_dispatch' })) });
    if (endpoint.endsWith('/cancel')) { cancelled = true; return ''; }
    if (endpoint.endsWith('/rerun')) return '';
    const firstRunStatus = cancelled ? 'completed' : 'queued';
    return JSON.stringify({ status: endpoint.endsWith('/1') ? firstRunStatus : 'in_progress', conclusion: cancelled ? 'cancelled' : null });
  });
  dispatchCi(config, 'example', 17, candidateSha, 'feature', missing, lane);
  vi.mocked(ci.ciSnapshot).mockReset().mockReturnValue(green);
  const waiting = queueCi(config, 'example', 17, candidateSha, 'feature');
  await vi.advanceTimersByTimeAsync(100); expect(await waiting).toEqual(green);
  expect(calls.filter(call => call.endsWith('/cancel'))).toEqual(['repos/maddevsio/i247/actions/runs/1/cancel']);
  expect(calls).toContain('run');
  expect(intents().some(name => name.endsWith('.ci-retry'))).toBe(true);
  expect(calls.filter(call => call.endsWith('/rerun'))).toEqual(['repos/maddevsio/i247/actions/runs/1/rerun']);
});

it.each(['cancelled'] as const)('recovers %s through policy and waits past the old run without repeating an uncertain request', async status => {
  const old = { ...green, status };
  vi.mocked(ci.ciSnapshot).mockReturnValue(old);
  const waiting = run();
  await vi.advanceTimersByTimeAsync(100);
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(2);
  expect(vi.mocked(ci.ciSnapshot).mock.calls[1][1]).not.toHaveProperty('run');
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...green, run: { ...green.run, id: 43 } });
  await vi.advanceTimersByTimeAsync(100);
  expect(await waiting).toMatchObject({ status: 'success', run: { id: 43 } });
  expect(requests()).toHaveLength(1);
  vi.mocked(ci.ciSnapshot).mockReturnValue(old);
  const repeated = run(); await vi.advanceTimersByTimeAsync(250);
  expect(await repeated).toMatchObject({ status: 'unavailable', reason: 'wait_timeout' });
  expect(requests()).toHaveLength(1);
  expect(await run('')).toEqual(old);
});

it.each([false, true])('recovers interruption around atomic request-phase publication (renamed=%s)', renamed => {
  vi.mocked(ci.ciSnapshot).mockReturnValue(missing);
  vi.spyOn(fs, 'renameSync').mockImplementationOnce((from, to) => {
    if (renamed) actualFs.renameSync(from, to);
    throw new Error('interrupted transition');
  });
  expect(() => dispatchCi(config, 'example', 17, candidateSha, 'feature')).toThrow('interrupted transition');
  expect(requests()).toHaveLength(0);
  dispatchCi(config, 'example', 17, candidateSha, 'feature');
  expect(requests()).toHaveLength(renamed ? 0 : 1);
});

function setup(status: 'no-run' | 'cancelled' = 'no-run') {
  vi.spyOn(policy, 'admitCiDispatch').mockReturnValue(false);
  vi.spyOn(policy, 'cancelPriorityRuns').mockImplementation(() => {});
  const snapshot = vi.mocked(ci.ciSnapshot).mockReturnValue({ ...green, status, run: status === 'no-run' ? null : green.run });
  return { snapshot, dispatch: () => dispatchCi(config, 'example', 17, candidateSha, 'feature'),
    intent: () => temp.path + '/.state/delivery-queue/' + intents().find(name => name.endsWith('.dispatch'))! };
}
it('redispatches an ordinary run cancelled for precedence through the shared path', () => {
  const f = setup('cancelled');
  f.dispatch(); f.dispatch();
  expect(requests()).toHaveLength(1);
});
it('retries pre-dispatch cancellation failure without losing the critical dispatch', () => {
  const f = setup();
  vi.mocked(policy.admitCiDispatch).mockReturnValue(true);
  vi.mocked(policy.cancelPriorityRuns).mockImplementationOnce(() => {
    expect(f.dispatch).toThrow('Writer busy');
    throw new Error('cancel HTTP 503');
  });
  expect(f.dispatch).toThrow('cancel HTTP 503');
  expect(requests()).toHaveLength(0);
  expect(JSON.parse(fs.readFileSync(f.intent(), 'utf8')) as unknown).toHaveProperty('phase', 'cancellation-pending');
  f.dispatch();
  expect(JSON.parse(fs.readFileSync(f.intent(), 'utf8')) as unknown).toHaveProperty('phase', 'workflow-request-uncertain');
  f.dispatch();
  expect(requests()).toHaveLength(1);
  expect(policy.cancelPriorityRuns).toHaveBeenCalledTimes(2);
});
it('gives each terminated attempt one recovery request', () => {
  const f = setup('cancelled');
  f.dispatch();
  f.snapshot.mockReturnValue({ ...nativeCiEvidence(), status: 'failure', run: { ...nativeCiEvidence().run, run_attempt: 2 } });
  f.dispatch(); f.dispatch();
  expect(requests()).toHaveLength(2);
});
it('retains legacy uncertainty and refuses corrupted binding or phase before external writes', () => {
  const f = setup(); f.dispatch();
  const path = f.intent();
  const { phase, ...binding } = readJsonMapping(fs.readFileSync(path, 'utf8'));
  expect(phase).toBe('workflow-request-uncertain');
  fs.writeFileSync(path, JSON.stringify(binding));
  f.dispatch();
  expect(requests()).toHaveLength(1);
  for (const invalid of [{ ...binding, phase: 'invalid' }, { ...binding, pr: 18, phase: 'cancellation-pending' }]) {
    fs.writeFileSync(path, JSON.stringify(invalid));
    expect(f.dispatch).toThrow('intent invalid');
  }
  expect(requests()).toHaveLength(1);
});

it('retains the same uncertain dispatch intent across a repository rename', () => {
  const f = setup();
  f.snapshot.mockReturnValue({ ...missing, repository: 'maddevsio/project-24-7' });
  f.dispatch();
  const path = f.intent();
  const before = fs.readFileSync(path, 'utf8');
  f.snapshot.mockReturnValue(missing);
  f.dispatch();
  expect(requests()).toHaveLength(1);
  expect(intents()).toHaveLength(1);
  expect(fs.readFileSync(path, 'utf8')).toBe(before);
  expect(JSON.parse(before) as unknown).toHaveProperty('repository', 'maddevsio/project-24-7');
});

it('persists merge/base binding across restarts and dispatches only CI after base movement', () => {
  const merge = 'c'.repeat(40), base = 'b'.repeat(40);
  const initial = { ...missing, identity: 'merge-result' as const, tested_sha: merge, base_sha: base };
  dispatchCi(config, 'example', 17, candidateSha, 'feature', initial);
  expect(requests()).toHaveLength(1);
  expect(requests()[0][1]).toEqual(expect.arrayContaining(['--field', `expected_merge=${merge}`, `expected_base=${base}`, '--field', `merge_short_sha=${merge.slice(0, 7)}`, '--field', `base_short_sha=${base.slice(0, 7)}`]));
  expect(JSON.parse(fs.readFileSync(temp.path + '/.state/delivery-queue/' + intents()[0], 'utf8'))).toMatchObject({ merge, base, sha: candidateSha, phase: 'workflow-request-uncertain' });
  dispatchCi(config, 'example', 17, candidateSha, 'feature', initial);
  expect(requests()).toHaveLength(1);
  vi.mocked(execFileSync).mockReturnValue('');
  dispatchCi(config, 'example', 17, candidateSha, 'feature', { ...initial, tested_sha: 'd'.repeat(40), base_sha: 'e'.repeat(40) });
  expect(requests()).toHaveLength(2);
  expect(intents()).toHaveLength(2);
});

it('prepares a stale tuple before explicit CI on the current base workflow and leaves the task head unchanged', () => {
  const stale = { ...missing, status: 'stale' as const, reason: 'merge_result_base_stale', identity: 'merge-result' as const, base_sha: 'b'.repeat(40) };
  const fresh = { ...missing, identity: 'merge-result' as const, base_sha: stale.base_sha, base_ref: 'main', tested_sha: 'c'.repeat(40) };
  const publish = vi.spyOn(artifacts, 'publishGithubMerge').mockReturnValue(fresh.tested_sha);
  const cleanup = vi.spyOn(artifacts, 'cleanupGithubMerges').mockImplementation(() => {});
  vi.mocked(ci.ciSnapshot).mockReturnValue(fresh);
  expect(dispatchCi(config, 'example', 17, candidateSha, '', stale)).toBe(stale);
  expect(publish).not.toHaveBeenCalled();
  dispatchCi(config, 'example', 17, candidateSha, 'feature', stale);
  expect(publish).toHaveBeenCalledWith(config, { pr: 17, head: candidateSha, base: stale.base_sha });
  expect(cleanup).toHaveBeenCalled();
  expect(requests()[0][1]).toEqual(expect.arrayContaining(['--ref', 'main', '--field', `expected_sha=${candidateSha}`]));
  expect(vi.mocked(ci.ciSnapshot).mock.calls[0][1]).toMatchObject({ sha: candidateSha, pr: '17' });
});

it.each(['ordinary', 'candidate'] as const)('ci-dispatch requests %s CI and notes an occupancy count/list mismatch', async lane => {
  const { runCli } = await import('../../src/cli/cli.js');
  const loader = await import('../../src/config/config-file.js');
  vi.spyOn(loader, 'loadConfig').mockReturnValue(config);
  config.ci.precedence = 'cancel-when-saturated';
  vi.mocked(ci.ciSnapshot).mockReturnValueOnce(missing).mockReturnValue(green);
  vi.mocked(execFileSync).mockReturnValue(JSON.stringify({ total_count: 1, workflow_runs: [] }));
  const output: string[] = [];
  const waiting = runCli(['ci-dispatch', '--config', 'fixture.yaml', '--sha', candidateSha, '--pr', '17', '--ref', 'feature', '--format', 'json', '--lane', lane], value => output.push(value));
  await vi.advanceTimersByTimeAsync(config.policy.ciWaitInitialMs);
  await waiting;
  expect(requests().filter(call => call[1]![0] === 'workflow')).toHaveLength(1);
  expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('count/list mismatch for queued (reported 1, received 0)'));
  expect(JSON.parse(output[0]) as unknown).toHaveProperty('status', lane === 'candidate' ? 'success' : 'no-run');
  expect(requests().find(call => call[1]![0] === 'workflow')![1]!.includes('runner_lane=candidate')).toBe(lane === 'candidate');
});

it('refuses a missing default-branch contract before persisting or sending intent', () => {
  vi.mocked(ci.ciSnapshot).mockReturnValue(missing);
  vi.mocked(contract.dispatchContractGuidance).mockReturnValue({ command: 'gh workflow run', next: 'target main has no candidate-dispatch contract' });
  expect(() => dispatchCi(config, 'example', 17, candidateSha, 'feature')).toThrow('target main has no candidate-dispatch contract');
  expect(requests()).toHaveLength(0);
});
it('surfaces GitHub dispatch stderr and explains observation-only retries', () => {
  const f = setup();
  vi.mocked(execFileSync).mockImplementation(command => {
    if (command === 'flock') return '';
    throw Object.assign(new Error('gh failed'), { stderr: 'workflow rejected (HTTP 422)' });
  });
  expect(f.dispatch).toThrow('CI dispatch failed: workflow rejected (HTTP 422)');
  f.dispatch();
  expect(requests()).toHaveLength(1);
  expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining('not re-sent'));
});

it.each(['ordinary', 'candidate'] as const)('promotes an existing queued run only for the candidate lane: %s', lane => {
  vi.spyOn(policy, 'admitCiDispatch').mockReturnValue(true);
  const queued = { ...green, status: 'pending' as const, run: { ...green.run, status: 'queued' } };
  expect(dispatchCi(config, 'example', 17, candidateSha, 'feature', queued, lane)).toEqual(queued);
  expect(policy.cancelPriorityRuns).toHaveBeenCalledTimes(lane === 'candidate' ? 1 : 0);
  expect(requests()).toHaveLength(0);
});


it.each(['prepare', 'request'])('checks workflow authorization before %s with the current snapshot', boundary => {
  const stale = { ...missing, status: 'stale' as const, reason: 'merge_result_base_stale', base_sha: 'b'.repeat(40) };
  const refreshed = { ...missing, base_ref: 'retargeted' };
  const publish = vi.spyOn(artifacts, 'publishGithubMerge').mockReturnValue('c'.repeat(40));
  vi.spyOn(artifacts, 'cleanupGithubMerges').mockImplementation(() => {});
  vi.mocked(ci.ciSnapshot).mockReturnValue(refreshed);
  const verify = vi.fn(snapshot => {
    if (boundary === 'prepare' || snapshot === refreshed) throw new Error('candidate changed');
  });
  expect(() => dispatchCi(config, 'example', 17, candidateSha, 'feature', stale, 'ordinary', undefined, verify)).toThrow('candidate changed');
  expect(verify.mock.calls.map(([snapshot]) => snapshot)).toEqual(boundary === 'prepare' ? [stale] : [stale, refreshed]);
  expect(publish).toHaveBeenCalledTimes(boundary === 'prepare' ? 0 : 1);
  expect(requests()).toHaveLength(0);
  expect(fs.existsSync(temp.path + '/.state/delivery-queue')).toBe(false);
});
