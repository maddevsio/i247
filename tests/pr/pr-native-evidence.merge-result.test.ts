import { expect, it } from 'vitest';
import { nativeResult } from '../../src/pr/pr-native-evidence.js';
import { readinessForIssue, type PrObservation } from '../../src/pr/pr-observation.js';
import { configuration, nativeCiEvidence, candidateSha as head, previousSha as base } from '../fixtures/fixture.js';

it('requires exact merge evidence and names merge/head/base in readiness', () => {
  const { config, facts, merge } = context();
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

it('requires each batch membership identity to match the exact PR head and tested composition', () => {
  const { config, facts, merge } = context();
  const evidence = { ...nativeCiEvidence(), candidate_sha: merge, tested_sha: merge,
    batch: { candidate: merge, head, pr: 17, position: 2 } };
  expect(nativeResult('ci', config, facts, evidence).verdict).toBe('passed');
  for (const batch of [{ ...evidence.batch, pr: 18 }, { ...evidence.batch, head: base }, { ...evidence.batch, candidate: base }]) {
    expect(nativeResult('ci', config, facts, { ...evidence, batch }).verdict).toBe('unknown');
  }
  expect(nativeResult('ci', config, facts, { ...evidence, candidate_sha: base }).verdict).toBe('unknown');
});

function context() {
  const config = readinessForIssue(configuration().projects.example.githubReadiness!, 8);
  config.delivery = { freshness: 'merge-result' };
  const facts = { pull: { number: 17, head: { sha: head }, base: { sha: base } } } as PrObservation;
  const merge = 'c'.repeat(40);
  return { config, facts, merge };
}
