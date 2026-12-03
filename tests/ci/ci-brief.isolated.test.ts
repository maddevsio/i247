import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { renderCi } from '../../src/ci/render-ci-status.js';
import { spawnSync } from 'node:child_process';
import { expect, it, vi, afterEach, beforeEach } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import * as fixtures from '../fixtures/check-fixture.js';
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { ciActionableBrief, readCheckArtifact } from '../../src/ci/ci-brief.js';
import * as native from '../fixtures/fixture.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
afterEach(() => vi.resetAllMocks());
beforeEach(() => vi.mocked(spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof spawnSync>));

it('reads only the selected run/attempt artifact and always removes temporary evidence', () => {
  const report = fixtures.checkFixture();
  let directory = '';
  const response = (content: string) => vi.mocked(spawnSync).mockImplementationOnce((_command, args) => {
    directory = String(args!.at(-1)); writeFileSync(`${directory}/ci-result.json`, content);
    return { status: 0 } as ReturnType<typeof spawnSync>;
  });
  response(JSON.stringify(report));
  expect(readCheckArtifact('owner/repo', report)).toEqual(report);
  expect(spawnSync).toHaveBeenCalledWith('gh', expect.arrayContaining(['--name', 'ci-result-42-1']), expect.objectContaining({ timeout: 30000 }));
  expect(existsSync(directory)).toBe(false);
  for (const content of ['invalid', JSON.stringify({ ...report, attempt: '2' }), 'x'.repeat(1048577)]) {
    response(content); expect(readCheckArtifact('owner/repo', report)).toBeNull();
  }
  for (const output of [{ status: 1 }, { status: 0, error: new Error('timeout') }, { status: 0 }]) {
    vi.mocked(spawnSync).mockReturnValueOnce(output as ReturnType<typeof spawnSync>);
    expect(readCheckArtifact('owner/repo', report)).toBeNull();
  }
});

it('adds an immediate brief without changing native evidence or trusting stale/absent diagnostics', () => {
  const base = native.nativeCiEvidence();
  const evidence = { ...base, status: 'success' as ReturnType<typeof import('../../src/ci/ci.js').ciSnapshot>['status'],
    jobs: [{ ...base.jobs[0], steps: [{ name: 'Required gate', status: 'completed', conclusion: 'failure' }] }] };
  const report = fixtures.checkFixture();
  const read = vi.fn(() => report);
  expect(ciActionableBrief(evidence, ci.ciNext(evidence, 'feature'), read)).toMatchObject({ status: 'success', run: '42', attempt: '1' });
  evidence.status = 'failure';
  expect(ciActionableBrief(evidence, ci.ciNext(evidence, 'feature'), read)).toMatchObject({ failed_stage: 'Required gate', diagnostic: 'Diagnostic unavailable' });
  expect(ciActionableBrief(evidence, ci.ciNext(evidence, 'feature'), read).next).not.toContain('Reuse');
  report.stages[4].status = 'failed'; report.stages[4].diagnostic = 'Expected 2, received 1';
  evidence.status = 'failure';
  expect(ciActionableBrief(evidence, ci.ciNext(evidence, 'feature'), read)).toMatchObject({ status: 'failure', failed_stage: 'tests', diagnostic: 'Expected 2, received 1' });
  expect(ciActionableBrief(evidence, ci.ciNext(evidence, 'feature'), () => null)).toMatchObject({ status: 'failure', failed_stage: 'Required gate', diagnostic: asymmetric.stringContaining('Diagnostic unavailable') });
  const cases = [
    ['pending', 'pending'],
    ['cancelled', 'failure'],
    ['stale', 'unknown'],
    ['no-run', 'unknown'],
    ['unavailable', 'unknown'],
    ['success', 'success'],
  ] as const;
  for (const [status, expected] of cases) {
    evidence.status = status;
    expect(ciActionableBrief(evidence, ci.ciNext(evidence, 'feature'), () => null).status).toBe(expected);
  }
  evidence.status = 'pending'; read.mockClear();
  expect(ciActionableBrief(evidence, ci.ciNext(evidence, 'feature'), read).status).toBe('pending');
  expect(read).not.toHaveBeenCalled();
  const absent = { ...evidence, run: null, jobs: [], tested_sha: null, status: 'no-run' as const };
  expect(ciActionableBrief(absent, ci.ciNext(absent, ''), read)).toMatchObject({ run: 'unavailable', attempt: 'unavailable', identity: ' · aaaaaaa', links: [] });
  evidence.jobs[0].steps[0].conclusion = 'success';
  expect(ciActionableBrief(evidence, ci.ciNext(evidence, 'feature'), () => null).failed_stage).toBeNull();
  const noSteps = { ...evidence, jobs: base.jobs };
  expect(ciActionableBrief(noSteps, ci.ciNext(noSteps, 'feature'), read).status).toBe('pending');
  noSteps.status = 'success';
  expect(ciActionableBrief(noSteps, ci.ciNext(noSteps, 'feature'), read).status).toBe('success');
  noSteps.status = 'failure'; noSteps.jobs[0].conclusion = 'failure';
  expect(ciActionableBrief(noSteps, ci.ciNext(noSteps, 'feature'), read).failed_stage).toBe('check');
  const emptySteps = { ...noSteps, jobs: [{ ...noSteps.jobs[0], steps: [] }] };
  expect(ciActionableBrief(emptySteps, ci.ciNext(emptySteps, 'feature'), () => null).failed_stage).toBe('check');
});

it('preserves the Playwright error and job URL identically in JSON and unabridged text', () => {
  const evidence = failingBrowserJob();
  const fixture = readFileSync(new URL('../fixtures/ci/playwright-failure.log', import.meta.url), 'utf8');
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: fixture + Array.from({ length: 80 }, (_, i) => `check\tfrontend-e2e\tcleanup ${i}`).join('\n') } as ReturnType<typeof spawnSync>);
  const next = ci.ciNext(evidence, 'feature');
  const brief = ciActionableBrief(evidence, next, () => null);
  expect(brief.diagnostic).toContain('Host system is missing dependencies to run browsers');
  expect(brief.diagnostic).toContain(evidence.jobs[0].html_url);
  expect(brief.diagnostic).not.toMatch(/cleanup|unrelated/);
  expect(renderCi({ ...evidence, brief, next })).toContain(brief.diagnostic);
});

it('preserves structured diagnostics and avoids job-log reads for a report or healthy pending run', () => {
  const evidence = failingBrowserJob(); const next = ci.ciNext(evidence, 'feature');
  const report = fixtures.checkFixture();
  report.stages[4].status = 'failed'; report.stages[4].diagnostic = 'structured error';
  expect(ciActionableBrief(evidence, next, () => report).diagnostic).toBe('structured error');
  const pending = { ...evidence, status: 'pending' as const, jobs: [{ ...evidence.jobs[0], steps: [] }] };
  ciActionableBrief(pending, next, () => null);
  expect(spawnSync).not.toHaveBeenCalled();
});

function failingBrowserJob() {
  const evidence = native.nativeCiEvidence();
  return { ...evidence, status: 'failure' as const, jobs: [{ ...evidence.jobs[0], status: 'completed',
    steps: [{ name: 'frontend-e2e', status: 'completed', conclusion: 'failure' }] }] };
}
