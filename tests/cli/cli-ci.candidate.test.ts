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

it.each([false, true])('candidate CLI waits for runner admission and retries displaced CI with quiet=%s', async quiet => {
  const temp = temporaryDirectory('candidate-cli-');
  try {
    vi.useFakeTimers();
    const config = fixture.configuration();
    config.projects.example.root = temp.path;
    config.projects.example.ci.precedence = 'never';
    vi.spyOn(loader, 'loadConfig').mockReturnValue(config);
    const queued = queuedCiEvidence();
    const started = { ...fixture.nativeCiEvidence(), status: 'pending' as const,
      run: { ...queued.run, status: 'in_progress' }, jobs: queued.jobs.map(job => ({ ...job, status: 'in_progress' })) };
    const observe = vi.spyOn(ci, 'ciSnapshot').mockReturnValue(queued);
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    vi.mocked(childProcess.execFileSync).mockImplementation((_command, args) => String(args![1]).endsWith('/rerun') ? '' : JSON.stringify({ status: 'completed', conclusion: 'cancelled' }));
    recordDisplacedRun(config, 'example', fixture.candidateSha, 99);
    const output: string[] = [];
    const waiting = runCli(['ci-dispatch', '--config', 'fixture.yaml', '--project', 'example', '--sha', fixture.candidateSha,
      '--pr', '17', '--ref', 'feature', '--lane', 'candidate', '--format', 'json', ...(quiet ? ['--quiet'] : [])], value => output.push(value));
    expect(output).toEqual([]);
    observe.mockReturnValue(started);
    await vi.advanceTimersByTimeAsync(config.projects.example.policy.ciWaitInitialMs);
    await waiting;
    expect(JSON.parse(output[0])).toMatchObject({ status: 'pending', run: { status: 'in_progress' } });
    const path = join(temp.path, config.projects.example.delivery.queue.stateDirectory, `${fixture.candidateSha}-99.ci-retry`);
    expect(JSON.parse(fs.readFileSync(path, 'utf8')).phase).toBe('retry-uncertain');
    expect(vi.mocked(childProcess.execFileSync).mock.calls.filter(call => String(call[1]![1]).endsWith('/rerun'))).toHaveLength(1);
    expect(stderr.mock.calls.some(([message]) => String(message).includes('CI queued'))).toBe(!quiet);
  } finally { temp.remove(); }
});
