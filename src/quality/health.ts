import { percentScale } from '../model/percent.js';
import { z } from 'zod';

const denseFileComplexity = 50;

const score = z.number().min(0).max(percentScale);
const count = z.int().nonnegative();
const metrics = ['clones', 'clonedLines', 'deadCodeFindings', 'deadCodeLines'] as const;
const baselineSchema = z.strictObject({ clones: count, clonedLines: count, deadCodeFindings: count, deadCodeLines: count });
const priorSchema = z.union([baselineSchema, z.strictObject({ health: score, complexity: score, denseFiles: z.record(z.string(), z.string().trim().min(1)) })]);
const reportSchema = z.object({ health: z.object({ score, dimensions: z.array(z.object({ id: z.string(), score, lines: count })) }), deadCode: z.object({ findings: count }) });
const complexitySchema = z.object({ summary: z.object({ files: z.array(z.object({ path: z.string(), complexity: z.number(), lines: count })), totalFiles: count }) });
const duplicatesSchema = z.object({ statistics: z.object({ total: z.object({ clones: count, duplicatedLines: count }) }) });

/** Scores remain informational; blocking source defect counts use independent ceilings. */
export function healthAssessment(report: unknown, complexity: unknown, baseline: unknown, duplicates: unknown) {
  const parsed = reportSchema.parse(report);
  const measured = parsed.health;
  const dimensions = measured.dimensions.filter(item => item.id === 'complexity');
  if (dimensions.length !== 1) throw new Error('Missing or ambiguous complexity health dimension');
  const ranking = complexitySchema.parse(complexity).summary;
  if (ranking.files.length !== ranking.totalFiles) throw new Error('Incomplete complexity ranking');
  const clones = duplicatesSchema.parse(duplicates).statistics.total;
  const dead = measured.dimensions.filter(item => item.id === 'dead-code');
  if (dead.length !== 1) throw new Error('Missing or ambiguous dead-code health dimension');
  return { health: measured.score, complexity: dimensions[0].score, contract: baselineSchema.parse(baseline),
    dense: ranking.files.filter(file => file.complexity > denseFileComplexity),
    counts: { clones: clones.clones, clonedLines: clones.duplicatedLines, deadCodeFindings: parsed.deadCode.findings, deadCodeLines: dead[0].lines } };
}

export function enforceHealth(assessment: ReturnType<typeof healthAssessment>, previous: unknown | null) {
  const prior = previous === null ? null : priorSchema.parse(previous);
  for (const metric of metrics) {
    if (prior !== null && 'clones' in prior && assessment.contract[metric] > prior[metric]) throw new Error(`${metric} baseline may only tighten`);
    if (assessment.counts[metric] > assessment.contract[metric]) throw new Error(`${metric} count above committed baseline`);
  }
}

export function healthText(assessment: ReturnType<typeof healthAssessment>) {
  return [`Health ${assessment.health}; complexity ${assessment.complexity} (informational)`,
    ...metrics.map(id => `${id}: ${assessment.counts[id]}; ceiling ${assessment.contract[id]}`),
    'Complex files (CX > 50, informational):', ...assessment.dense.map(file => `${file.path}: CX ${file.complexity}, ${file.lines} lines`)].join('\n');
}
