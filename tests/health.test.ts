import { expect, it } from 'vitest';
import { enforceHealth, healthAssessment, healthText } from '../src/health.ts';

const baseline = { health: 80, complexity: 76, denseFiles: { 'dense.ts': 'Cohesive schema validation' } };
const report = (health = 81, complexity = 77) => ({ health: { score: health, dimensions: [{ id: 'complexity', score: complexity }] } });
const ranking = { summary: { totalFiles: 2, files: [{ path: 'dense.ts', complexity: 51, lines: 80 }, { path: 'simple.ts', complexity: 50, lines: 20 }] } };
const assess = () => healthAssessment(report(), ranking, baseline);

it('accepts equal or raised floors with sufficient measured scores and reports every complex file', () => {
  const assessment = assess();
  enforceHealth(assessment, baseline);
  enforceHealth(assessment, { ...baseline, health: 79, complexity: 75 });
  enforceHealth(assessment, null);
  expect(healthText(assessment)).toContain('dense.ts: CX 51, 80 lines — Cohesive schema validation');
  expect(healthText(assessment)).not.toContain('simple.ts');
  expect(assessment.dense).toHaveLength(1);
});
it.each([{ health: 79 }, { complexity: 75 }])('rejects lowering either score below its floor: %j', patch => {
  expect(() => enforceHealth({ ...assess(), ...patch }, baseline)).toThrow('below committed baseline');
});
it.each([{ health: 81 }, { complexity: 77 }])('rejects lowering either committed baseline even with green measurements: %j', patch => {
  expect(() => enforceHealth(assess(), { ...baseline, ...patch })).toThrow('may only tighten');
});
it('requires reasons without changing the measured scores', () => {
  const assessment = healthAssessment(report(), ranking, { ...baseline, denseFiles: {} });
  expect(healthText(assessment)).toContain('needs assessment');
  expect(() => enforceHealth(assessment, null)).toThrow('dense.ts');
  expect(assessment.health).toBe(81);
  expect(assessment.complexity).toBe(77);
});
it('refuses incomplete or malformed observations and contracts', () => {
  expect(() => healthAssessment({ health: { score: 81, dimensions: [] } }, ranking, baseline)).toThrow('Missing complexity');
  expect(() => healthAssessment(report(), { summary: { ...ranking.summary, totalFiles: 3 } }, baseline)).toThrow('Incomplete');
  for (const value of [null, { health: -1 }, { ...baseline, health: 101 }, { ...baseline, complexity: NaN }, { ...baseline, denseFiles: { a: '' } }]) {
    expect(() => healthAssessment(report(), ranking, value)).toThrow();
  }
  expect(() => healthAssessment(report(), {}, baseline)).toThrow();
  expect(() => healthAssessment(report(Infinity), ranking, baseline)).toThrow();
  expect(() => enforceHealth(assess(), {})).toThrow();
});
