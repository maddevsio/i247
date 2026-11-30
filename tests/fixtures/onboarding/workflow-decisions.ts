import { bindWorkflowImplementer, managementKey, recordManagementRun, recordWorkflowAssignment, recordWorkflowCandidate, type WorkflowCandidate, type WorkflowThread } from '../../../src/runtime/management-state.js';
import type { FactoryConfig } from '../../../src/config/config.js';

export function selectFixtureDecisionRoles(config: FactoryConfig, selection: { issue: number; environment: string; project: string; scopeLabel: string }) {
  const contract = config.githubReadiness!;
  contract.testFixture = true;
  contract.taskDefaults = { scopeLabel: selection.scopeLabel, outcomes: [
    { id: 'REVIEW', source: 'review', meaning: 'Independent review', next: 'Review exact candidate', requiredForDelivery: true },
    { id: 'ACCEPT', source: 'decision', meaning: 'Independent acceptance', next: 'Check approved criteria', requiredForDelivery: true },
  ] };
  contract.decisionRoles = { review: ['reviewer'], acceptance: ['acceptor'] };
  config.t3 = { environmentId: selection.environment, management: {
    ref: 'i247-management', params: { project: selection.project, issue: selection.issue, taskBase: 'main' },
  } };
  const placement = { placement: 'standalone' } as const;
  config.topology.actors = { ...config.topology.actors, reviewer: placement, acceptor: placement };
  config.roles.reviewer = { ...config.roles.dispatcher, permissions: ['review.record'] };
  config.roles.acceptor = { ...config.roles.dispatcher, permissions: ['acceptance.record'] };
  return contract;
}

export async function recordFixtureWorkflowCandidate(config: FactoryConfig, path: string,
  selected: { runId: string; issue: number; requirements: string; worker: WorkflowThread; candidate: WorkflowCandidate }) {
  const { runId, issue, requirements, worker } = selected;
  const key = managementKey(path);
  await recordManagementRun(config, key, () => ({ runId, workflow: 'i247-management', status: 'running' }));
  const assignment = await recordWorkflowAssignment(config, key, issue, () => requirements);
  await bindWorkflowImplementer(config, key, assignment, worker);
  const candidate = await recordWorkflowCandidate(config, key, assignment, worker, selected.candidate);
  return { key, assignment, candidate };
}
