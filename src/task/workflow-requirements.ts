import { recordReconciledRequirements } from '../runtime/management-requirements-state.js';
import { authorize, type Actor } from '../config/authorization.js';
import { loadConfig } from '../config/config-file.js';
import { t3Environment } from '../config/t3-selectors.js';
import { TaskAdmissionBlocked, VerbRefusal } from '../model/verb-refusal.js';
import { managementKey, managementStopped, readManagement, readWorkflowTaskState, withWorkflowAssignment, type WorkflowAssignment } from '../runtime/management-state.js';
import { queueCapacity } from '../runtime/management-queue-scope.js';
import { workflowRole } from '../runtime/workflow-role.js';
import { approvedWorkflowRequirements } from './workflow-task-admission.js';

export function workflowReconciliationStopped(path: string) {
  return stopped(loadConfig(path), path);
}

function stopped(config: ReturnType<typeof loadConfig>, path: string) {
  return readManagement(config, path, managementStopped) === true;
}

export function observeRequirementsChange(path: string, assignment: WorkflowAssignment) {
  const config = loadConfig(path);
  if (stopped(config, path)) return { stopped: true } as const;
  try {
    const requirements = approvedWorkflowRequirements(config, assignment.issue, assignment.requirements);
    if (stopped(config, path)) return { stopped: true } as const;
    return { requirements };
  } catch (error) {
    if (!(error instanceof TaskAdmissionBlocked)) throw error;
    return { blocked: error.message };
  }
}

export async function reconcileWorkflowRequirements(config: ReturnType<typeof loadConfig>, path: string, actor: Actor, issue: number) {
  const current = readWorkflowTaskState(config, path, issue, Boolean(queueCapacity(config)));
  if (!current) return null;
  authorize(config, actor, 'github.update');
  authorize(config, actor, 'work.submit');
  if (actor.role !== workflowRole(config, 'work.submit') || actor.sessionId !== current.threadId || current.environment !== t3Environment(config)) {
    throw new VerbRefusal('Only the assigned T3 implementer can reconcile this workflow issue.');
  }
  if (stopped(config, path)) throw new VerbRefusal('STOP is active for this installation.');
  const { assignment } = current;
  const reviewed = approvedWorkflowRequirements(config, issue, assignment.requirements);
  const changed = await withWorkflowAssignment(config, managementKey(path), assignment, database => {
    if (assignment.requirements === reviewed) return false;
    recordReconciledRequirements(database, assignment.run, reviewed);
    return true;
  });
  return { command: 'task-reconcile', issue, changed, requirements: reviewed, alias: actor.role,
    next: 'Continue the assigned step using the reconciled requirements.' };
}
