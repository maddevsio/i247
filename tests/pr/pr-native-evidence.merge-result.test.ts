import { expect, it } from 'vitest';
import { nativeResult } from '../../src/pr/pr-native-evidence.js';
import { readinessForIssue, type PrObservation } from '../../src/pr/pr-observation.js';
import { configuration, nativeCiEvidence, candidateSha as head, previousSha as base } from '../fixtures/fixture.js';

it('requires exact merge evidence and names merge/head/base in readiness', () => {
  const config = readinessForIssue(configuration().projects.example.githubReadiness!, 8);
  config.delivery = { ...config.delivery, freshness: 'merge-result' };
  const facts = { pull: { number: 17, head: { sha: head }, base: { sha: base } } } as PrObservation;
  const merge = 'c'.repeat(40);
  const evidence = { ...nativeCiEvidence(), identity: 'merge-result' as const, pr: '17', tested_sha: merge, base_sha: base };
  expect(nativeResult('ci', config, facts).verdict).toBe('unknown');
  expect(nativeResult('ci', config, facts, nativeCiEvidence()).verdict).toBe('unknown');
  expect(nativeResult('ci', config, facts, { ...evidence, pr: '18' }).verdict).toBe('unknown');
  expect(nativeResult('ci', config, facts, { ...evidence, candidate_sha: base }).verdict).toBe('unknown');
  expect(nativeResult('ci', config, facts, { ...evidence, base_sha: null }).verdict).toBe('unknown');
  expect(nativeResult('ci', config, facts, { ...evidence, base_sha: head }).verdict).toBe('passed');
  const result = nativeResult('ci', config, facts, evidence);
  expect(result.verdict).toBe('passed');
  for (const revision of [merge, head, base]) expect(result.status).toContain(revision);
  Reflect.deleteProperty(facts.pull, 'base');
  expect(nativeResult('ci', config, facts, evidence).verdict).toBe('unknown');
});

it('binds batch CI to the admitted heads and retains the exact candidate run', () => {
  const config = readinessForIssue(configuration().projects.example.githubReadiness!, 8);
  config.delivery = { ...config.delivery, freshness: 'merge-result' };
  const facts = { pull: { number: 17, head: { sha: head }, base: { sha: base } } } as PrObservation;
  const evidence = { ...nativeCiEvidence(), tested_sha: 'c'.repeat(40), batch: { base, members: [{ pr: 18, head: base }, { pr: 17, head }] } };
  expect(nativeResult('ci', config, facts, evidence).verdict).toBe('passed');
  for (const invalid of [
    { ...evidence, status: 'failure' as const }, { ...evidence, tested_sha: null },
    { ...evidence, batch: { base, members: [{ pr: 17, head: base }] } },
  ]) expect(nativeResult('ci', config, facts, invalid).verdict).toBe('unknown');
});
