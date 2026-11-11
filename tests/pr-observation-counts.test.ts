import { readinessForIssue } from '../src/pr-observation.js';
import { spawnSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { githubFixture } from './github-fixture.js';
import { nativeCiEvidence } from './fixture.js';
import { observePr } from '../src/pr-observation.js';
import { observeCi, publishReadiness } from '../src/pr-status.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

it('records bounded observations and retains fresh guards across publication and retries', () => {
  const fixture = githubFixture(); fixture.ciSpy.mockRestore();
  const config = readinessForIssue(fixture.config.projects.sample.githubReadiness!, 8);
  config.outcomes[0].source = 'ci';
  config.ciSource = { repository: 'maddevsio/project-24-7', workflow: 'check.yml', requiredJobs: ['check'] };
  const evidence = nativeCiEvidence();
  let attempt = 1;
  let requests: string[] = [];
  vi.mocked(spawnSync).mockImplementation((_command, args) => {
    const path = String(args!.at(-1)); requests.push(path);
    const run = { ...evidence.run, run_attempt: attempt };
    const value = path.includes('/workflows/') ? { total_count: 1, workflow_runs: [run] }
      : path.includes('/jobs?') ? { total_count: 1, jobs: [{ ...evidence.jobs[0], run_attempt: attempt }] } : run;
    return { status: 0, stdout: JSON.stringify(value) } as never;
  });
  const measure = (action: () => void) => { fixture.calls.length = 0; requests = []; action(); return fixture.calls.length + requests.length; };
  expect(measure(() => { const facts = observePr(config, 17); observeCi(config, facts); })).toBe(7);
  expect(measure(() => { expect(publishReadiness(config, 17).changed).toBe(true); })).toBe(19);
  expect(requests.filter(path => path.includes('/jobs?'))).toHaveLength(1);
  expect(measure(() => { expect(publishReadiness(config, 17).changed).toBe(false); })).toBe(14);
  expect(requests.filter(path => path.includes('/jobs?'))).toHaveLength(1);
  let pulls = 0;
  fixture.hook((endpoint, patch) => { if (!patch && endpoint.endsWith('/pulls/17') && ++pulls === 2) fixture.pull.body = 'Concurrent edit'; });
  expect(measure(() => { expect(() => publishReadiness(config, 17)).toThrow('facts changed'); })).toBe(14);
  expect(fixture.calls.some(call => call.patch)).toBe(false);
  fixture.hook(); fixture.pull.body = 'Human context';
  pulls = 0;
  fixture.hook((endpoint, patch) => { if (!patch && endpoint.endsWith('/pulls/17') && ++pulls === 2) attempt = 2; });
  expect(() => publishReadiness(config, 17)).toThrow('facts changed');
  expect(requests.filter(path => path.includes('/attempts/2/jobs'))).toHaveLength(1);
  expect(fixture.calls.some(call => call.patch)).toBe(false);
});
