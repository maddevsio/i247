import { beforeEach, expect, it, vi } from 'vitest';
import { ciOccupancy, ciOccupancyReport } from '../../src/ci/ci-occupancy.js';
import { admitCiDispatch } from '../../src/ci/ci-priority.js';
import { admitThrottleCi } from '../../src/throttle/throttle-ci.js';
import { withThrottle } from '../../src/throttle/throttle-runtime.js';
import * as observation from '../../src/pr/pr-observation.js';
import { configuration, nativeCiEvidence } from '../fixtures/fixture.js';
import { throttleScenario } from '../fixtures/throttle-fixture.js';

let config: ReturnType<typeof configuration>;
let runs: Record<string, unknown>[];
let jobs: { total_count: number; jobs: unknown[] };
beforeEach(() => {
  config = configuration();
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-14T12:00:00Z'));
  runs = [{ id: 42, status: 'queued', created_at: '2026-11-14T10:00:00Z', head_branch: 'main' }];
  jobs = { total_count: 0, jobs: [] };
  vi.spyOn(observation, 'github').mockImplementation(endpoint => {
    if (endpoint.includes('/jobs?')) return jobs;
    const selected = endpoint.includes('status=queued') ? runs : [];
    return { total_count: selected.length, workflow_runs: selected };
  });
});
it('ignores old jobless main runs and reports their id and age; configured threshold controls admission', () => {
  expect(ciOccupancy(config, 'example')).toEqual({ active: [], ignored: [{ id: 42, age_minutes: 120 }] });
  expect(ciOccupancyReport(config, 'example').example).toMatchObject({ status: 'available', ignored: [{ id: 42, age_minutes: 120 }] });
  config.projects.example.ci.precedence = 'cancel-when-saturated';
  expect(admitCiDispatch(config, 'example', 17)).toBe(false);
  config.projects.example.ci.staleQueuedMinutes = 120;
  expect(ciOccupancy(config, 'example').active).toEqual([42]);
});
it.each([
  { created_at: '2026-11-14T11:59:00Z' }, { created_at: 'invalid' }, { created_at: undefined },
  { created_at: '2026-11-15T10:00:00Z' }, { status: 'in_progress' }, { status: undefined },
])('keeps fresh, undated and non-queued runs occupied: %j', changes => {
  runs = [{ ...runs[0], ...changes }];
  expect(ciOccupancy(config, 'example')).toEqual({ active: [42], ignored: [] });
  expect(observation.github).not.toHaveBeenCalledWith(expect.stringContaining('/jobs?'));
});
it.each([{ total_count: 1, jobs: [{}] }, { total_count: 1, jobs: [] }, { total_count: 0, jobs: [{}] }])('counts old runs with job evidence %j', evidence => {
  jobs = evidence;
  expect(ciOccupancy(config, 'example')).toEqual({ active: [42], ignored: [] });
});
it('counts a ghost that starts running between reads only once', () => {
  vi.mocked(observation.github).mockImplementation(endpoint => {
    if (endpoint.includes('/jobs?')) return jobs;
    return { total_count: 1, workflow_runs: [{ ...runs[0], status: endpoint.includes('status=queued') ? 'queued' : 'in_progress' }] };
  });
  expect(ciOccupancy(config, 'example')).toEqual({ active: [42], ignored: [] });
  expect(ciOccupancy(config, 'example', ['in_progress', 'queued'])).toEqual({ active: [42], ignored: [] });
});
it('fails closed on incomplete runs and malformed or failed jobs; reporting preserves unknown', () => {
  const boundary = vi.mocked(observation.github);
  boundary.mockReturnValueOnce({ total_count: 2, workflow_runs: [] });
  expect(() => ciOccupancy(config, 'example')).toThrow('incomplete');
  boundary.mockImplementation(() => { throw new Error('offline'); });
  expect(ciOccupancyReport(config)).toEqual({ example: { status: 'unavailable', active: null, ignored: [] } });
  boundary.mockReturnValue({ total_count: 1, workflow_runs: runs });
  expect(() => ciOccupancy(config, 'example')).toThrow();
  delete config.projects.example.githubReadiness!.ciSource;
  expect(ciOccupancyReport(config)).toEqual({});
  delete config.projects.example.githubReadiness;
  expect(ciOccupancyReport(config)).toEqual({});
  expect(ciOccupancyReport(configuration(), 'absent')).toEqual({});
});
it('notices uncertain throttle reservations after ignoring a ghost run', async () => {
  const scenario = throttleScenario();
  runs = [{ ...runs[0], created_at: '2026-11-12T00:00:00Z' }];
  const initial = { ...nativeCiEvidence(), status: 'no-run' as const, run: null };
  try {
    await withThrottle(scenario.config, 'example', () => {
      admitThrottleCi(scenario.config, 'example', 17, initial.candidate_sha, initial);
      const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      admitThrottleCi(scenario.config, 'example', 18, initial.candidate_sha, initial);
      expect(stderr).toHaveBeenCalledWith(expect.stringContaining('dispatch outcome uncertain; proceeding'));
    });
  } finally { scenario.close(); }
});

it('shows ignored runs in ci-status and capacity JSON and text output without writes', async () => {
  const loader = await import('../../src/config/config-file.js');
  const ci = await import('../../src/ci/ci.js');
  const throttle = await import('../../src/throttle/throttle-runtime.js');
  const { runCli } = await import('../../src/cli/cli.js');
  vi.spyOn(loader, 'loadConfig').mockReturnValue(config);
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue(nativeCiEvidence());
  vi.spyOn(throttle, 'throttleCapacity').mockResolvedValue({ source: 'builtin', status: 'unknown', reason: 'unconnected', observed_at: null, freshness: 'unknown', cached: false, products: [] });
  for (const verb of ['ci-status', 'capacity']) {
    for (const format of ['json', 'text']) {
      const output: string[] = [];
      await runCli([verb, ...(verb === 'ci-status' ? ['--sha', nativeCiEvidence().candidate_sha] : []), '--config', 'fixture.yaml', '--project', 'example', '--format', format], value => output.push(value));
      if (format === 'json') expect(JSON.parse(output[0]).ci_occupancy.example.ignored).toEqual([{ id: 42, age_minutes: 120 }]);
      else {
        expect(output[0]).toContain('ci_occupancy.example.ignored: id: 42');
        expect(output[0]).toContain('age_minutes: 120');
      }
    }
  }
  expect(vi.mocked(observation.github).mock.calls.every(([endpoint]) => !endpoint.includes('/cancel'))).toBe(true);
});
