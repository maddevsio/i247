import { rowAction } from '../../../src/board/board-action.js';
import { readTrackedConfig } from '../../../src/config/tracked-config.js';
import { readWorkflow } from '../../../src/config/workflow.js';
import { readinessForIssue, type ReadinessConfig } from '../../../src/pr/pr-observation.js';
import type { projectTaskStatus } from '../../../src/task/task-status.js';
import type { ciSnapshot } from '../../../src/ci/ci.js';

export function matrixBoardAction(candidate: { config: ReadinessConfig; status: ReturnType<typeof projectTaskStatus> }, evidence: ReturnType<typeof ciSnapshot>, pull: unknown) {
  const factory = readTrackedConfig('tests/fixtures/configuration/legacy-i247.yaml');
  const contract = readinessForIssue({ ...factory.githubReadiness!, workflow: readWorkflow(factory, factory), delivery: candidate.config.delivery }, 8);
  const rows = contract.outcomes.map(row => ({ ...row, verdict: row.source === 'ci' && evidence.status !== 'success' ? 'unknown' : 'passed' }));
  const marks = Object.fromEntries(rows.map(row => [row.id, row.verdict]));
  const task = { ...candidate.status, advisory: { admission: {} }, dependencies: { complete: true, items: [] }, assignment: { active: true }, requirementsCurrent: true };
  const facts = { task, candidates: [pull], pull, readiness: { rows }, integration: null, contract, ci: evidence } as unknown as Parameters<typeof rowAction>[0];
  return rowAction(facts, marks, factory, factory);
}
