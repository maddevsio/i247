import { afterEach, expect, it, vi } from 'vitest';
import * as freshness from '../../src/delivery/github-delivery-freshness.js';
import * as observation from '../../src/pr/pr-observation.js';
import { verifyDeliveryFreshness } from '../../src/delivery/delivery-freshness.js';
import { nativeCiEvidence, configuration, candidateSha as head, previousSha as base } from '../fixtures/fixture.js';

function fixture() {
  const settings = observation.readinessForIssue(configuration().projects.example.githubReadiness!, 8);
  const comparison = { ref: 'main', sha: base, behind: 3 };
  const evidence = { ...nativeCiEvidence(), identity: 'merge-result' as const, tested_sha: 'c'.repeat(40), base_sha: base };
  vi.spyOn(observation, 'liveBaseComparison').mockReturnValue(comparison);
  const read = vi.spyOn(freshness, 'deliveryFreshness').mockImplementation(() => ({ base: comparison.sha, ci: evidence }));
  const run = () => verifyDeliveryFreshness(settings, 17, head);
  return { settings, comparison, evidence, read, run };
}
afterEach(() => vi.restoreAllMocks());
it('does not impose a main-merge rule on head CI projects', () => {
  const f = fixture();
  expect(f.run).not.toThrow();
  expect(f.read).not.toHaveBeenCalled();
  f.comparison.behind = 0;
  expect(f.run).not.toThrow();
});
it('allows a behind but clean head with exact merge-result CI', () => {
  const f = fixture();
  f.settings.delivery = { freshness: 'merge-result' };
  expect(f.run).not.toThrow();
  expect(f.read).toHaveBeenCalledWith(f.settings, 17, head);
  f.comparison.sha = 'd'.repeat(40);
  expect(f.run).toThrow('merge-result CI required');
  f.evidence.base_sha = f.comparison.sha;
  expect(f.run).not.toThrow();
});
it('refuses non-green merge CI before any merge effect', () => {
  const f = fixture();
  f.settings.delivery = { freshness: 'merge-result' };
  f.read.mockReturnValue({ base, ci: { ...f.evidence, status: 'pending' } });
  expect(f.run).toThrow('retain task-impl, review and acceptance');
  f.read.mockReturnValue({ base, ci: { ...f.evidence, tested_sha: null } });
  expect(f.run).toThrow('merge-result CI required');
});
