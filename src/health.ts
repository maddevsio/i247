import { z } from 'zod';

const score = z.number().finite().min(0).max(100);
export const healthBaselineSchema = z.object({
  health: score, complexity: score,
  denseFiles: z.record(z.string(), z.string().trim().min(1)),
});
const reportSchema = z.object({ health: z.object({ score, dimensions: z.array(z.object({ id: z.string(), score })) }) });
const complexitySchema = z.object({ summary: z.object({ files: z.array(z.object({ path: z.string(), complexity: z.number(), lines: z.number() })), totalFiles: z.number() }) });

/** Reasons explain retained responsibilities; they never exempt lines from scoring. */
export function healthAssessment(report: unknown, complexity: unknown, baseline: unknown) {
  const measured = reportSchema.parse(report).health;
  const dimension = measured.dimensions.find(item => item.id === 'complexity');
  if (!dimension) throw new Error('Missing complexity health dimension');
  const ranking = complexitySchema.parse(complexity).summary;
  if (ranking.files.length !== ranking.totalFiles) throw new Error('Incomplete complexity ranking');
  const contract = healthBaselineSchema.parse(baseline);
  const dense = ranking.files.filter(file => file.complexity > 50);
  return { health: measured.score, complexity: dimension.score, contract, dense };
}

type Assessment = ReturnType<typeof healthAssessment>;
export function enforceHealth(assessment: Assessment, previous: unknown | null) {
  const { contract } = assessment;
  if (previous !== null) {
    const prior = healthBaselineSchema.parse(previous);
    if (contract.health < prior.health || contract.complexity < prior.complexity) throw new Error('Health baseline may only tighten');
  }
  if (assessment.health < contract.health || assessment.complexity < contract.complexity) throw new Error('Health score below committed baseline');
  const unexplained = assessment.dense.filter(file => !Object.hasOwn(contract.denseFiles, file.path));
  if (unexplained.length) throw new Error(`Complex files need recomposition or a reason: ${unexplained.map(file => file.path).join(', ')}`);
}

export function healthText(assessment: Assessment) {
  return [`Health ${assessment.health}; complexity ${assessment.complexity}; baseline ${assessment.contract.health}/${assessment.contract.complexity}`,
    'Files driving complexity down (CX > 50):', ...assessment.dense.map(file => `${file.path}: CX ${file.complexity}, ${file.lines} lines — ${assessment.contract.denseFiles[file.path] ?? 'needs assessment'}`)].join('\n');
}
