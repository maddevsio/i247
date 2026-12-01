import { loadConfig } from '../config/config-file.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { queueCapacity } from '../runtime/management-queue-scope.js';
import { managementKey, requireWorkflowSelection, withWorkflowAssignment, type WorkflowAssignment, type WorkflowThread } from '../runtime/management-state.js';
import { readImplementationRecovery } from '../runtime/workflow-receipts.js';
import { observeScope } from './workflow-task-admission.js';

export function assertApprovedImplementationRecoveryScope(configPath: string, issue: number, approvedRequirements: string) {
  const config = loadConfig(configPath);
  const contract = config.githubReadiness;
  if (!contract || !queueCapacity(config)) {
    throw new VerbRefusal('Implementation recovery requires a configured queue scope.');
  }
  if (observeScope(config, contract, issue, true, true) !== approvedRequirements) {
    throw new VerbRefusal('Approved requirements changed before implementation recovery.');
  }
}

export async function recoverImplementationScope(
  configPath: string, assignment: WorkflowAssignment, thread: WorkflowThread, approvedRequirements: string,
) {
  if (approvedRequirements === assignment.requirements) {
    throw new VerbRefusal('Implementation recovery requires a fresh approved queue scope.');
  }
  const config = loadConfig(configPath);
  const key = managementKey(configPath);
  const selected = await requireWorkflowSelection(config, key, assignment.issue);
  if (selected.run !== assignment.run || ![assignment.requirements, approvedRequirements].includes(selected.requirements)) {
    throw new VerbRefusal('Implementation recovery no longer matches the current coordinator assignment.');
  }
  await readImplementationRecovery(assignment.run, thread);
  assertApprovedImplementationRecoveryScope(configPath, assignment.issue, approvedRequirements);
  return withWorkflowAssignment(config, key, selected, database => {
    const owner = database.prepare('SELECT thread, environment FROM workflow_implementer WHERE run = ?').get(selected.run);
    if (owner?.thread !== thread.threadId || owner.environment !== thread.environment) {
      throw new VerbRefusal('Implementation recovery requires the assigned worker.');
    }
    if (database.prepare('SELECT 1 FROM workflow_candidate WHERE run = ?').get(selected.run)) {
      throw new VerbRefusal('Implementation recovery requires an assignment without a recorded candidate.');
    }
    database.prepare('UPDATE workflow_assignment SET requirements = ? WHERE run = ?').run(approvedRequirements, selected.run);
    return { ...selected, requirements: approvedRequirements };
  });
}
