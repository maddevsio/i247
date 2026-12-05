import * as loader from '../../src/config/config-file.js';
import * as childProcess from 'node:child_process';
import * as fixture from '../fixtures/fixture.js';
import { recordDisplacedRun } from '../../src/ci/ci-priority-retry.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { runCli } from '../../src/cli/cli.js';
import * as ci from '../../src/ci/ci.js';
import { queuedCiEvidence } from '../fixtures/ci-evidence.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

function candidateConfig(root: string) {
  vi.useFakeTimers();
  const config = fixture.configuration();
  config.root = root;
  config.ci.precedence = 'never';
  vi.spyOn(loader, 'loadConfig').mockReturnValue(config);
  return config;
}

it.each([false, true])('candidate CLI waits for runner admission and retries displaced CI with quiet=%s', async quiet => {
  const temp = temporaryDirectory('candidate-cli-');
  try {
    const config = candidateConfig(temp.path);
    const queued = queuedCiEvidence();
    const started = { ...fixture.nativeCiEvidence(), status: 'pending' as const,
      run: { ...queued.run, status: 'in_progress' }, jobs: queued.jobs.map(job => ({ ...job, status: 'in_progress' })) };
    const observe = vi.spyOn(ci, 'ciSnapshot').mockReturnValue(queued);
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    vi.mocked(childProcess.execFileSync).mockImplementation((_command, args) => String(args![1]).endsWith('/rerun') ? '' : JSON.stringify({ status: 'completed', conclusion: 'cancelled' }));
    recordDisplacedRun(config, fixture.candidateSha, 99);
    const output: string[] = [];
    const waiting = runCli(['ci-dispatch', '--config', 'fixture.yaml', '--sha', fixture.candidateSha,
      '--pr', '17', '--ref', 'feature', '--lane', 'candidate', '--format', 'json', ...(quiet ? ['--quiet'] : [])], value => output.push(value));
    expect(output).toEqual([]);
    observe.mockReturnValue(started);
    await vi.advanceTimersByTimeAsync(config.policy.ciWaitInitialMs);
    await waiting;
    expect(JSON.parse(output[0])).toMatchObject({ status: 'pending', run: { status: 'in_progress' } });
    const path = join(temp.path, config.delivery.queue.stateDirectory, `${fixture.candidateSha}-99.ci-retry`);
    expect(JSON.parse(fs.readFileSync(path, 'utf8')) as unknown).toHaveProperty(['phase'], 'retry-uncertain');
    expect(vi.mocked(childProcess.execFileSync).mock.calls.filter(call => String(call[1]![1]).endsWith('/rerun'))).toHaveLength(1);
    expect(stderr.mock.calls.some(([message]) => String(message).includes('CI queued'))).toBe(!quiet);
  } finally { temp.remove(); }
});

it('retains the sent receipt when candidate dispatch discovers a new run', async () => {
  const temp = temporaryDirectory('candidate-send-');
  const config = candidateConfig(temp.path);
  const green = fixture.nativeCiEvidence();
  vi.spyOn(ci, 'ciSnapshot').mockReturnValueOnce({ ...green, status: 'failure' })
    .mockReturnValue({ ...green, run: { ...green.run, id: green.run.id + 1 } });
  vi.mocked(childProcess.execFileSync).mockReturnValue('');
  const output: string[] = [];
  try {
    const waiting = runCli(['ci-dispatch', '--config', 'fixture.yaml', '--sha', fixture.candidateSha,
      '--pr', '17', '--ref', 'feature', '--lane', 'candidate', '--quiet'], text => output.push(text));
    await vi.advanceTimersByTimeAsync(config.policy.ciWaitInitialMs);
    await waiting;
    expect(output[0]).toContain('CI dispatch sent; run observed: success');
    expect(output[0]).toContain(`--after-run ${green.run.id}`);
    expect(vi.mocked(childProcess.execFileSync).mock.calls.filter(call => call[1]?.[0] === 'workflow')).toHaveLength(1);
  } finally { temp.remove(); }
});
