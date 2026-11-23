import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { boundedDiagnostic, collectMetrics, executeStages, persistCheck } from '../../src/quality/check-execution.js';
import { checkFixture, checkStage } from '../fixtures/check-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

const command = (name: string) => ({ name, command: 'npm', args: ['run', name] });
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));

it('persists before execution and after each exit, marking unexecuted work skipped', () => {
  const result = { ...checkFixture(), stages: [] };
  const snapshots: Parameters<typeof executeStages>[0]['stages'][] = [];
  const persist = vi.fn<Parameters<typeof executeStages>[2]>(value => {
    snapshots.push(structuredClone(value.stages));
  });
  let clock = 0;
  const execute = vi.fn().mockReturnValueOnce({ status: 0 }).mockReturnValueOnce({ status: 1, stdout: 'context', stderr: 'precise failure' });
  expect(executeStages(result, ['lint', 'tests', 'build'].map(command), persist, execute, () => clock += 10)).toBe(false);
  expect(execute).toHaveBeenCalledTimes(2);
  expect(snapshots[0][0].status).toBe('unknown');
  expect(result.stages).toMatchObject([{ status: 'passed', duration_ms: 10 }, { status: 'failed', diagnostic: asymmetric.stringContaining('precise failure') }, { status: 'skipped' }]);
  expect(boundedDiagnostic('x'.repeat(2000))).toHaveLength(1200);
  expect(boundedDiagnostic('\x1b[31m  ')).toBe('Diagnostic unavailable');
  const empty = { ...checkFixture(), stages: [] };
  vi.mocked(spawnSync).mockReturnValueOnce({ status: null, error: new Error('spawn failed') } as ReturnType<typeof spawnSync>);
  expect(executeStages(empty, [command('build')], vi.fn())).toBe(false);
  expect(empty.stages).toMatchObject([{ diagnostic: 'spawn failed', status: 'failed' }]);
  expect(executeStages({ ...checkFixture(), stages: [] }, [command('build')], vi.fn(), () => ({ status: 0 }))).toBe(true);
});

it('collects only actual machine metrics and tolerates partial/no reports', () => {
  const result = checkFixture();
  const coverage = { pct: 100 };
  collectMetrics(result, '/reports', path => {
    if (path.endsWith('tests.json')) return { numTotalTests: 12, numPassedTests: 11, numFailedTests: 1 };
    if (path.includes('coverage')) return { total: { statements: coverage, branches: coverage, functions: coverage, lines: coverage } };
    return { duplicates: [], findings: [{}, {}, {}] };
  });
  expect(result.stages[4].metrics).toEqual({ tests: 12, passed: 11, failed: 1, statements: 100, branches: 100, functions: 100, lines: 100 });
  expect(result.stages[5].metrics).toEqual({ findings: 0 });
  expect(result.stages[6].metrics).toEqual({ findings: 3 });
  collectMetrics(result, '/reports', () => { throw new Error('absent'); });
  expect(result.stages[6].status).toBe('passed');
  const partial = { ...checkFixture(), stages: [checkStage('tests')] };
  collectMetrics(partial, '/reports', path => {
    if (path.includes('coverage')) throw new Error('No coverage after tests failed');
    return { numTotalTests: 4, numPassedTests: 3, numFailedTests: 1 };
  });
  expect(partial.stages[0].metrics).toMatchObject({ tests: 4, passed: 3, failed: 1, statements: 'unavailable' });
  collectMetrics(partial, '/reports', () => ({ numTotalTests: -1, numPassedTests: Infinity }));
  expect(partial.stages[0].metrics).toMatchObject({ tests: 'unavailable', passed: 'unavailable', failed: 'unavailable' });
  const uncovered = { ...checkFixture(), stages: [checkStage('tests', 'failed')] };
  const low = { ...coverage, pct: 99.92 };
  collectMetrics(uncovered, '/reports', path => path.endsWith('tests.json') ? { numTotalTests: 208, numPassedTests: 208, numFailedTests: 0 } : {
    total: { statements: coverage, branches: low, functions: coverage, lines: coverage },
    'src/ci/ci-runner.ts': { statements: coverage, branches: low },
    'src/healthy.ts': { statements: coverage, branches: coverage, functions: coverage, lines: coverage },
    'src/unavailable.ts': null,
  });
  expect(uncovered.stages[0]).toMatchObject({ status: 'failed', diagnostic: 'Coverage below 100%: src/ci/ci-runner.ts: branches 99.92%' });
  collectMetrics(uncovered, '/reports', path => path.endsWith('tests.json') ? { numTotalTests: 208, numPassedTests: 208, numFailedTests: 0 } : {
    total: { statements: coverage, branches: coverage, functions: coverage, lines: coverage },
    'src/healthy.ts': { statements: coverage, branches: coverage },
  });
  collectMetrics({ ...checkFixture(), stages: [checkStage('tests'), { ...checkStage('skipped'), duration_ms: null }] }, '/absent');
  const directory = temporaryDirectory('check-result-');
  const path = `${directory.path}/result.json`;
  persistCheck(path, result);
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(result);
  directory.remove();
});

it('does not count strings as issue lists and retains valid fields in a partial coverage report', () => {
  const result = checkFixture();
  collectMetrics(result, '/reports', path => {
    if (path.endsWith('tests.json')) return { numTotalTests: 12 };
    if (path.includes('coverage')) return { total: { branches: { pct: 99 } } };
    return { duplicates: 'not a list', findings: 'not a list' };
  });
  expect(result.stages[4].metrics).toMatchObject({ tests: 12, statements: 'unavailable', branches: 99 });
  expect(result.stages[5].metrics.findings).toBeUndefined();
  expect(result.stages[6].metrics.findings).toBeUndefined();
});
