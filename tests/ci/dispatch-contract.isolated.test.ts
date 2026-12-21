import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import * as api from '../../src/ci/api.js';
import * as ci from '../../src/ci/ci.js';
import * as config from '../../src/config/file.js';
import { runCli } from '../../src/cli/cli.js';
import { dispatchContractGuidance } from '../../src/ci/dispatch-contract.js';
import { mergeResultTitle } from '../../src/ci/merge-result.js';
import { configuration, nativeCiEvidence } from '../fixtures/fixture.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn(() => ''), spawnSync: vi.fn(() => ({ status: 1 })) }));
vi.mock('../../src/ci/api.js', () => ({ ciApi: vi.fn() }));
afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); });
const evidence = { ...nativeCiEvidence(), base_ref: 'main' };
const adapter = readFileSync(new URL('../../examples/ci/check.yml', import.meta.url), 'utf8');
function workflow(source: string) {
  vi.mocked(api.ciApi).mockReturnValue({ content: Buffer.from(source).toString('base64') });
}
it.each(['on: { workflow_dispatch: null }', 'on: { workflow_dispatch: { inputs: {} } }', ''])('explains a missing contract with a branch bootstrap command (%s)', async source => {
  workflow(source);
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue({ ...evidence, status: 'no-run' });
  vi.spyOn(config, 'loadConfig').mockReturnValue(configuration());
  const output = vi.fn<(text: string) => void>();
  await runCli(['ci-status', '--config', 'fixture', '--sha', evidence.candidate_sha, '--ref', 'bootstrap', '--format', 'json'], output);
  const result: unknown = JSON.parse(output.mock.calls[0][0]);
  expect(result).toMatchObject({ next: { state: 'bootstrap-required', command: "gh workflow run 'check.yml' --repo 'maddevsio/i247' --ref 'bootstrap'" } });
  expect(result).toHaveProperty('next.next', expect.stringContaining('target main has no candidate-dispatch contract'));
  expect(api.ciApi).toHaveBeenCalledWith('repos/maddevsio/i247/contents/.github/workflows/check.yml?ref=main');
});
it('requires all sent inputs, including merge identity and candidate lane', () => {
  workflow('on:\n  workflow_dispatch:\n    inputs:\n' + ['expected_sha', 'candidate_short_sha', 'candidate_ref', 'candidate_pr'].map(key => `      ${key}: { type: string }`).join('\n'));
  expect(dispatchContractGuidance(evidence, 'feature')).toBeNull();
  expect(dispatchContractGuidance({ ...evidence, identity: 'merge-result' }, 'feature')).not.toBeNull();
  expect(dispatchContractGuidance(evidence, 'feature', true)).not.toBeNull();
});
it('leaves branch dispatch and unavailable refs alone', () => {
  expect(dispatchContractGuidance({ ...evidence, base_ref: undefined }, 'feature')).toBeNull();
  expect(dispatchContractGuidance(evidence, '')).toBeNull();
  expect(api.ciApi).not.toHaveBeenCalled();
});
it('preserves observation errors instead of inferring a missing contract', () => {
  vi.mocked(api.ciApi).mockImplementation(() => { throw new Error('contents unavailable'); });
  expect(() => dispatchContractGuidance(evidence, 'feature')).toThrow('contents unavailable');
});
it('accepts the complete merge contract and shell-quotes branch names', () => {
  workflow('on:\n  workflow_dispatch:\n    inputs:\n' + ['expected_sha', 'candidate_short_sha', 'candidate_ref', 'candidate_pr', 'expected_merge', 'expected_base', 'merge_short_sha', 'base_short_sha', 'runner_lane'].map(key => `      ${key}: {}`).join('\n'));
  expect(dispatchContractGuidance({ ...evidence, identity: 'merge-result' }, 'feature', true)).toBeNull();
  workflow('on: {}');
  expect(dispatchContractGuidance(evidence, "owner's-branch")?.command).toContain("'owner'\\''s-branch'");
});

it('accepts the shipped workflow for ordinary and delivery merge dispatches', () => {
  workflow(adapter);
  const mergeEvidence = { ...evidence, identity: 'merge-result' } as const;
  expect(dispatchContractGuidance(mergeEvidence, 'feature')).toBeNull();
  expect(dispatchContractGuidance(mergeEvidence, 'feature', true)).toBeNull();
});

it('keeps the required job and its merge identity aligned with CI observation', () => {
  const parsed = parse(adapter) as {
    'run-name': string;
    jobs: Record<string, { steps: Array<{ name: string; run?: string }> }>;
  };
  const format = mergeResultTitle('{0}', '{1}', '{2}', '{3}', false);
  expect(parsed['run-name']).toContain(
    `inputs.expected_merge && format('${format}', inputs.candidate_pr, inputs.merge_short_sha, inputs.candidate_short_sha, inputs.base_short_sha)`,
  );
  expect(parsed['run-name']).toContain("inputs.runner_lane == 'candidate' && ' · delivery' || inputs.candidate_pr && ' · ordinary'");
  expect(Object.keys(parsed.jobs)).toEqual(['check']);
  const steps = parsed.jobs.check!.steps;
  expect(steps.at(-2)?.name).toContain(
    `inputs.expected_merge && format('Verify candidate identity · ${format}', inputs.candidate_pr, inputs.expected_merge, inputs.expected_sha, inputs.expected_base)`,
  );
  expect(steps.at(-2)?.run).toContain('verifyCandidate(process.env');
  expect(steps.at(-1)?.run).toBe('make check');
});
