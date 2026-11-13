import { job, reply, run } from '../fixtures/ci-fixture.js';
import * as childProcess from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { ciNext, ciSnapshot } from '../../src/ci/ci.js';
import { parseConfig } from '../../src/config/config.js';
import { configuration as config, candidateSha as head } from '../fixtures/fixture.js';

it('observes only the selected project CI contract, without falling back to global CI', () => {
  const settings = config();
  settings.projects.other = structuredClone(settings.projects.example);
  settings.projects.other.githubReadiness!.repository = 'other/repo';
  settings.projects.other.githubReadiness!.ciSource = { repository: 'other/repo', workflow: 'other.yml', requiredJobs: ['other-check'] };
  settings.projects.other.githubReadiness!.requiredChecks = ['other-check'];
  reply({ ...run, path: '.github/workflows/other.yml' }, { total_count: 1, jobs: [{ ...job, name: 'other-check' }] });
  expect(ciSnapshot(settings, { sha: head, run: '42', project: 'other' })).toMatchObject({ status: 'success', repository: 'other/repo', workflow: 'other.yml', required_jobs: ['other-check'] });
  expect(vi.mocked(childProcess.spawnSync).mock.calls[0][1]).toContain('repos/other/repo/actions/runs/42');
  vi.mocked(childProcess.spawnSync).mockClear();
  delete settings.projects.other.githubReadiness!.ciSource;
  const absent = ciSnapshot(settings, { sha: head, project: 'other' });
  expect(absent).toMatchObject({ status: 'unavailable', reason: 'unconfigured', repository: null });
  expect(ciNext(absent, 'feature')).toMatchObject({ state: 'unavailable', command: null });
  for (const project of ['', 'missing', '__proto__']) expect(() => ciSnapshot(settings, { sha: head, project })).toThrow('Unknown project');
  expect(() => ciSnapshot({}, { sha: head, project: 'other' })).toThrow('Unknown project');
  delete settings.projects.other.githubReadiness;
  expect(ciSnapshot(settings, { sha: head, project: 'other' })).toMatchObject({ status: 'unavailable', reason: 'unconfigured' });
  expect(childProcess.spawnSync).not.toHaveBeenCalled();
});


it('returns unavailable for absent config, authentication/API/JSON/schema/timeout/output errors without leaking stderr', () => {
  const absent = config();
  delete absent.projects.example.githubReadiness!.ciSource;
  expect(ciSnapshot(absent, { project: 'example', sha: head }).reason).toBe('unconfigured');
  expect(childProcess.spawnSync).not.toHaveBeenCalled();
  for (const result of [{ status: 1, stderr: 'secret' }, { status: 0, error: new Error('timeout') }, { status: 0, stdout: 'invalid' }, { status: 0, stdout: '{}' }]) {
    vi.mocked(childProcess.spawnSync).mockReturnValueOnce(result as unknown as ReturnType<typeof childProcess.spawnSync>);
    expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' })).toMatchObject({ status: 'unavailable', reason: 'github_or_payload_unavailable' });
  }
  vi.mocked(childProcess.spawnSync).mockImplementationOnce(() => { throw new Error('spawn unavailable'); });
  expect(ciSnapshot(config(), { project: 'example', sha: head }).status).toBe('unavailable');
  reply(run, {});
  expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' }).status).toBe('unavailable');
});


it('validates trusted configuration and command selectors before contacting GitHub', () => {
  const unbound = config();
  delete unbound.projects.example.githubReadiness!.ciSource;
  expect(parseConfig(unbound).projects.example.githubReadiness!.ciSource).toBeUndefined();
  const foreign = config();
  foreign.projects.example.githubReadiness!.ciSource!.repository = 'other/repo';
  expect(() => parseConfig(foreign)).toThrow('Readiness CI repository must match');
  for (const source of [{ repository: 'bad', workflow: 'check.yml', requiredJobs: ['check'] },
    { repository: 'owner/repo', workflow: '../check.yml', requiredJobs: ['check'] },
    { repository: 'owner/repo', workflow: 'check.yml', requiredJobs: [] },
    { repository: 'owner/repo', workflow: 'check.yml', requiredJobs: ['check', 'check'] }]) {
    expect(() => parseConfig({ ...config(), ciSource: source })).toThrow();
  }
  for (const request of [{}, { sha: 'short' }, { sha: head, run: '-1' },
    { sha: head, mode: 'pr-merge' }, { sha: head, mode: 'pr-merge', run: '42' }, { sha: head, mode: 'other' }]) {
    expect(() => ciSnapshot(config(), { ...request, project: 'example' })).toThrow();
  }
  expect(childProcess.spawnSync).not.toHaveBeenCalled();
});
