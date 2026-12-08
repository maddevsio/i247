import { expect, it } from 'vitest';
import { integrateBranchEvidence } from '../../src/ci/parallel-evidence.ts';
import type { CheckResult } from '../../src/quality/check-result.ts';

const plan = { name: 'plan', status: 'passed', duration_ms: 5, diagnostic: null, metrics: { head: 'head', base: 'base' } } as const;
const entry: CheckResult = {
  version: 1, sha: 'merge', run: '1', attempt: '2', ref: 'main', pr: '42',
  expected_stages: ['plan', 'conformance'], stages: [plan], links: [],
};
const conformance = { ...plan, name: 'conformance', status: 'failed', diagnostic: 'matrix failure' } as const;
const report = { ...entry, stages: [plan, conformance] };

it('preserves failed branch evidence and its timing for the canonical summary', () => {
  expect(integrateBranchEvidence(entry, 'conformance', report)?.stages).toEqual([plan, conformance]);
});

it('rejects missing, mismatched and duplicate branch evidence', () => {
  for (const invalid of [
    null, { ...report, attempt: '1' }, { ...report, pr: '43' },
    { ...report, stages: [{ ...plan, metrics: { ...plan.metrics, base: 'stale' } }, conformance] },
    entry,
  ]) expect(integrateBranchEvidence(entry, 'conformance', invalid)).toBeNull();
  expect(integrateBranchEvidence(report, 'conformance', report)).toBeNull();
});

it('retains a coverage failure when later test-job stages did not run', () => {
  const failedTests = { ...conformance, name: 'tests', diagnostic: 'coverage threshold not met', metrics: { lines: 99 } };
  expect(integrateBranchEvidence(entry, 'tests', { ...report, stages: [plan, failedTests] })?.stages).toEqual([plan, failedTests]);
  expect(integrateBranchEvidence(entry, 'tests', { ...report, stages: [plan, { ...failedTests, status: 'passed' }] })).toBeNull();
});
