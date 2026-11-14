import * as childProcess from 'node:child_process';
import { afterAll, afterEach, vi } from 'vitest';
import { ciSnapshot } from '../../src/ci/ci.js';
import { configuration as config, candidateSha as head, nativeCiEvidence, twoTargetConfigFile } from './fixture.js';


vi.mock('node:child_process', () => ({ spawnSync: vi.fn(), execFileSync: vi.fn() }));

export const targets = twoTargetConfigFile();

afterAll(() => targets.remove());


export const { run, jobs: [job] } = nativeCiEvidence();

export function reply(...values: unknown[]) {
  for (const value of values) vi.mocked(childProcess.spawnSync).mockReturnValueOnce({ status: 0, stdout: JSON.stringify(value) } as ReturnType<typeof childProcess.spawnSync>);
}

export function observe(runChanges = {}, jobs: unknown[] = [job], count = jobs.length) {
  reply({ ...run, ...runChanges }, { total_count: count, jobs });
  return ciSnapshot(config(), { project: 'example', sha: head, run: '42' });
}

afterEach(() => vi.resetAllMocks());
