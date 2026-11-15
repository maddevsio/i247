import { expect, it } from 'vitest';
import { enforceHealth, healthAssessment, healthText } from '../../src/quality/health.ts';

const baseline = { clones: 1, clonedLines: 5, deadCodeFindings: 1, deadCodeLines: 3 };
const report = (health = 81, complexity = 77) => ({ health: { score: health, dimensions: [{ id: 'complexity', score: complexity, lines: 0 }, { id: 'dead-code', score: 99, lines: 3 }] }, deadCode: { findings: 1 } });
const ranking = { summary: { totalFiles: 2, files: [{ path: 'dense.ts', complexity: 51, lines: 80 }, { path: 'simple.ts', complexity: 50, lines: 20 }] } };
const clones = { statistics: { total: { clones: 1, duplicatedLines: 5 } } };
const assess = () => healthAssessment(report(), ranking, baseline, clones);

it('accepts equal or tightened ceilings and reports complex files without reasons', () => {
  const assessment = assess();
  enforceHealth(assessment, baseline);
  enforceHealth(assessment, { clones: 2, clonedLines: 6, deadCodeFindings: 2, deadCodeLines: 4 });
  enforceHealth(assessment, null);
  enforceHealth(assessment, { health: 99, complexity: 99, denseFiles: {} });
  expect(healthText(assessment)).toContain('dense.ts: CX 51, 80 lines');
  expect(healthText(assessment)).not.toContain('simple.ts');
  expect(healthText(assessment)).toContain('clonedLines: 5; ceiling 5');
  expect(healthText(assessment)).toContain('deadCodeLines: 3; ceiling 3');
  expect(assessment.dense).toHaveLength(1);
});
it.each(Object.keys(baseline) as (keyof typeof baseline)[])('rejects a raw %s increase independently', metric => {
  const assessment = assess(); assessment.counts[metric]++;
  expect(() => enforceHealth(assessment, baseline)).toThrow(`${metric} count above committed baseline`);
});
it.each(Object.keys(baseline) as (keyof typeof baseline)[])('rejects raising the %s ceiling despite green measurements', metric => {
  const assessment = assess(); assessment.contract[metric]++;
  expect(() => enforceHealth(assessment, baseline)).toThrow(`${metric} baseline may only tighten`);
});
it('keeps overall health, complexity and smoothed defect scores informational', () => {
  const measured = report(0, 0); measured.health.dimensions.push({ id: 'duplication', score: 0, lines: 0 });
  const assessment = healthAssessment(measured, ranking, baseline, clones);
  expect(() => enforceHealth(assessment, baseline)).not.toThrow();
  expect(healthText(assessment)).toContain('Health 0; complexity 0 (informational)');
});
it('refuses missing, ambiguous or incomplete observations', () => {
  for (const dimensions of [[], [{ id: 'complexity', score: 1 }, { id: 'complexity', score: 2 }]]) {
    expect(() => healthAssessment({ ...report(), health: { score: 80, dimensions: [...dimensions.map(item => ({ ...item, lines: 0 })), report().health.dimensions[1]] } }, ranking, baseline, clones)).toThrow('Missing or ambiguous complexity');
  }
  expect(() => healthAssessment(report(), { summary: { ...ranking.summary, totalFiles: 3 } }, baseline, clones)).toThrow('Incomplete');
  for (const dead of [[], [report().health.dimensions[1], report().health.dimensions[1]]]) {
    expect(() => healthAssessment({ ...report(), health: { score: 80, dimensions: [report().health.dimensions[0], ...dead] } }, ranking, baseline, clones)).toThrow('Missing or ambiguous dead-code');
  }
});
it('refuses malformed counts, reports and historical contracts', () => {
  for (const value of [null, {}, { ...baseline, clones: -1 }, { ...baseline, clonedLines: 1.5 }, { ...baseline, deadCodeLines: NaN }, { ...baseline, complexity: 50 }]) {
    expect(() => healthAssessment(report(), ranking, value, clones)).toThrow();
  }
  expect(() => healthAssessment(report(), {}, baseline, clones)).toThrow();
  expect(() => healthAssessment(report(Infinity), ranking, baseline, clones)).toThrow();
  expect(() => healthAssessment(report(), ranking, baseline, {})).toThrow();
  expect(() => healthAssessment({ ...report(), deadCode: {} }, ranking, baseline, clones)).toThrow();
  for (const prior of [{}, { clones: 0 }, { health: 80, complexity: 70 }, { ...baseline, extra: 1 }]) expect(() => enforceHealth(assess(), prior)).toThrow();
});
