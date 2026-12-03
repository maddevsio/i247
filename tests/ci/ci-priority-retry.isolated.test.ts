import * as fs from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { candidateSha, configuration } from '../fixtures/fixture.js';

import { recordDisplacedRun, retryDisplacedRuns, carryDisplacedRuns } from '../../src/ci/ci-priority-retry.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('node:fs', async original => ({ ...await original<typeof fs>() }));
let temp: ReturnType<typeof temporaryDirectory>;
let config: ReturnType<typeof configuration>;
let directory: string;
beforeEach(() => {
  temp = temporaryDirectory('displaced-ci-'); config = configuration(); config.root = temp.path;
  directory = join(temp.path, config.delivery.queue.stateDirectory);
});
afterEach(() => { vi.restoreAllMocks(); temp.remove(); });
const record = (run = 17) => recordDisplacedRun(config, candidateSha, run);
const retry = () => retryDisplacedRuns(config, candidateSha);
const receipt = (): unknown => JSON.parse(fs.readFileSync(join(directory, `${candidateSha}-17.ci-retry`), 'utf8'));

it('records before displacement and retries each cancelled run once after runner admission', () => {
  let status = 'queued', conclusion = 'success';
  vi.mocked(execFileSync).mockImplementation((_command, args) => String(args![1]).endsWith('/rerun') ? '' : JSON.stringify({ status, conclusion }));
  retry(); record(); record();
  fs.writeFileSync(join(directory, 'unrelated'), '');
  fs.writeFileSync(join(directory, `${'f'.repeat(40)}-1.ci-retry`), '');
  expect(receipt()).toEqual({ run: 17, phase: 'displaced' });
  retry(); expect(receipt()).toHaveProperty('phase', 'displaced');
  status = 'completed'; retry(); expect(receipt()).toHaveProperty('phase', 'displaced');
  conclusion = 'cancelled'; retry(); retry();
  expect(receipt()).toHaveProperty('phase', 'retry-uncertain');
  expect(vi.mocked(execFileSync).mock.calls.filter(call => String(call[1]![1]).endsWith('/rerun'))).toHaveLength(1);
});

it('retains an uncertain retry request without sending it twice', () => {
  record();
  vi.mocked(execFileSync).mockImplementation((_command, args) => {
    if (String(args![1]).endsWith('/rerun')) throw new Error('transport uncertain');
    return JSON.stringify({ status: 'completed', conclusion: 'cancelled' });
  });
  expect(retry).toThrow('transport uncertain');
  expect(retry).not.toThrow();
  expect(receipt()).toHaveProperty('phase', 'retry-uncertain');
});

it('moves queued-batch retry ownership while preserving an existing uncertain request', () => {
  record();
  const next = 'f'.repeat(40);
  const carry = () => carryDisplacedRuns(config, candidateSha, next);
  carry();
  expect(fs.existsSync(join(directory, `${candidateSha}-17.ci-retry`))).toBe(false);
  const target = join(directory, `${next}-17.ci-retry`);
  fs.writeFileSync(target, JSON.stringify({ run: 17, phase: 'retry-uncertain' }));
  record(); carry();
  expect(JSON.parse(fs.readFileSync(target, 'utf8')) as unknown).toHaveProperty('phase', 'retry-uncertain');
});

it.each(['record', 'carry'])('refuses disk failure before losing retry evidence: %s', action => {
  record();
  vi.spyOn(fs, 'writeFileSync').mockImplementation(() => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); });
  const write = action === 'record' ? () => record(18) : () => carryDisplacedRuns(config, candidateSha, 'e'.repeat(40));
  expect(write).toThrow('disk full');
  expect(receipt()).toHaveProperty('phase', 'displaced');
});
