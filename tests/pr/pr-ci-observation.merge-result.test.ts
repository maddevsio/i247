import { afterEach, expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import { observeCi } from '../../src/pr/pr-ci-observation.js';
import { readinessForIssue, type PrObservation } from '../../src/pr/pr-observation.js';
import { configuration, nativeCiEvidence, candidateSha } from '../fixtures/fixture.js';

afterEach(() => vi.restoreAllMocks());
it('observes merge-result CI with its PR identity and reuses it within the same publication', () => {
  const config = readinessForIssue(configuration().projects.example.githubReadiness!, 8);
  config.delivery = { ...config.delivery, freshness: 'merge-result' };
  const facts = { pull: { number: 17, head: { sha: candidateSha } } } as PrObservation;
  const evidence = { ...nativeCiEvidence(), identity: 'merge-result' as const, pr: '17' };
  const read = vi.spyOn(ci, 'ciSnapshot').mockReturnValue(evidence);
  const observations = { ci: new Map(), briefs: new Map() };
  expect(observeCi(config, facts, undefined, observations)).toBe(evidence);
  expect(read).toHaveBeenCalledWith(config, { allowPreviousBase: true, sha: candidateSha, pr: '17' }, undefined);
  expect(observeCi(config, facts, undefined, observations)).toBe(evidence);
  expect(read).toHaveBeenCalledOnce();
});
