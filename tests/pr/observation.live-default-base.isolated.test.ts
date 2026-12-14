import { data, deliveryCandidate, verbState } from '../fixtures/task-verb-fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { liveBaseComparison, observePr, readinessForIssue } from '../../src/pr/observation.js';
import { prCheck, prStatus } from '../../src/pr/status.js';
import { deliverCandidate } from '../../src/cli/verb-publication.js';

it('uses the live default tip for status, check and delivery despite an unchanged PR snapshot', () => {
  deliveryCandidate();
  const settings = readinessForIssue(verbState.f.config.githubReadiness!, 8);
  const staleBase = verbState.f.pull.base.sha;
  const tip = 'e'.repeat(40);
  let containsTip = false;
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    const endpoint = String(args?.[1]);
    if (endpoint.endsWith('/branches/main')) return JSON.stringify({ commit: { sha: tip } });
    if (endpoint.includes('/compare/')) {
      expect(endpoint).toBe(`repos/maddevsio/i247/compare/${tip}...${data.candidateSha}`);
      return JSON.stringify({ behind_by: containsTip ? 0 : 1 });
    }
    return transport(command, args, options);
  });
  const status = () => prStatus(settings, observePr(settings, 17));
  expect(status()).toMatchObject({ wait: 'behind main — worker' });
  expect(prCheck(settings, 17).ready).toBe(false);
  expect(verbState.f.pull.base.sha).toBe(staleBase);
  containsTip = true;
  expect(status().blockers).toEqual([]);
  expect(prCheck(settings, 17).criteriaReady).toBe(true);
  expect(prCheck(settings, 17).ready).toBe(true);
  expect(deliverCandidate(settings, 17, { ci: new Map(), briefs: new Map(), candidate: observePr(settings, 17) })).toMatchObject({ merged: true, closed: true });
});

it('refuses delivery when the live branch cannot be observed', () => {
  deliveryCandidate();
  const settings = readinessForIssue(verbState.f.config.githubReadiness!, 8);
  verbState.f.hook(endpoint => {
    if (endpoint.endsWith('/branches/main')) throw new Error('Live branch unavailable');
  });
  expect(() => deliverCandidate(settings, 17)).toThrow('Live branch unavailable');
  expect(verbState.f.pull.merged).toBe(false);
});

it.each([[undefined, 'trunk'], [':default', 'trunk'], ['dev', 'dev']])('resolves target %s to %s in the live comparison', (targetBranch, expected) => {
  const settings = readinessForIssue(verbState.f.config.githubReadiness!, 8);
  settings.delivery.targetBranch = targetBranch;
  vi.mocked(execFileSync).mockImplementation((_command, args) => {
    const endpoint = String(args?.[1]);
    if (endpoint === `repos/${settings.repository}`) return JSON.stringify({ default_branch: 'trunk' });
    if (endpoint.endsWith(`/branches/${expected}`)) return JSON.stringify({ commit: { sha: data.previousSha } });
    expect(endpoint).toContain(`/compare/${data.previousSha}...${data.candidateSha}`);
    return JSON.stringify({ behind_by: 0 });
  });
  expect(liveBaseComparison(settings, data.candidateSha, expected)).toEqual({ ref: expected, sha: data.previousSha, behind: 0 });
});

it('reports an absent named target with the observed setup base', () => {
  const settings = readinessForIssue(verbState.f.config.githubReadiness!, 8);
  settings.delivery.targetBranch = 'dev';
  vi.mocked(execFileSync).mockImplementation((_command, args) => {
    const endpoint = String(args?.[1]);
    if (endpoint.endsWith('/branches/dev')) throw Object.assign(new Error('absent'), { stderr: 'gh: Not Found (HTTP 404)' });
    if (endpoint.endsWith('/branches/main')) return JSON.stringify({ commit: { sha: data.previousSha } });
    return JSON.stringify({ default_branch: 'main' });
  });
  expect(() => liveBaseComparison(settings, data.candidateSha)).toThrow(`dev is missing; propose creating it from main at ${data.previousSha}`);
  vi.mocked(execFileSync).mockImplementationOnce(() => { throw new Error('network error'); });
  expect(() => liveBaseComparison(settings, data.candidateSha)).toThrow('network error');
  vi.mocked(execFileSync).mockImplementationOnce(() => { throw Object.assign(new Error('absent'), { stderr: 'gh: Not Found (HTTP 404)' }); })
    .mockImplementationOnce(() => { throw new Error('network error'); });
  expect(() => liveBaseComparison(settings, data.candidateSha)).toThrow(/dev is missing$/);
});
