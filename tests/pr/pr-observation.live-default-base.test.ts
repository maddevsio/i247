import { data, deliveryCandidate, verbState } from '../fixtures/task-verb-fixture.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { observePr, readinessForIssue } from '../../src/pr/pr-observation.js';
import { prCheck, prStatus } from '../../src/pr/pr-status.js';
import { deliverCandidate } from '../../src/cli/verb-publication.js';

it('uses the live default tip for status, check and delivery despite an unchanged PR snapshot', () => {
  deliveryCandidate();
  const settings = readinessForIssue(verbState.f.config.projects.example.githubReadiness!, 8);
  const cached = observePr(settings, 17);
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
  expect(() => deliverCandidate(settings, 17, { ci: new Map(), briefs: new Map(), candidate: cached }))
    .toThrow('merge origin/main');
  expect(verbState.f.pull.merged).toBe(false);
  expect(verbState.f.issues.get(8)!.state).toBe('open');
  expect(verbState.f.pull.base.sha).toBe(staleBase);
  containsTip = true;
  expect(status().blockers).toEqual([]);
  expect(prCheck(settings, 17).criteriaReady).toBe(true);
  expect(prCheck(settings, 17).ready).toBe(true);
  expect(deliverCandidate(settings, 17, { ci: new Map(), briefs: new Map(), candidate: observePr(settings, 17) })).toMatchObject({ merged: true, closed: true });
});

it('refuses delivery when the live branch cannot be observed', () => {
  deliveryCandidate();
  const settings = readinessForIssue(verbState.f.config.projects.example.githubReadiness!, 8);
  verbState.f.hook(endpoint => {
    if (endpoint.endsWith('/branches/main')) throw new Error('Live branch unavailable');
  });
  expect(() => deliverCandidate(settings, 17)).toThrow('Live branch unavailable');
  expect(verbState.f.pull.merged).toBe(false);
});
