import { decisionStage, readWorkflow, reviewBeforeCi, workflowStages } from '../config/workflow.js';
import { decisionsFor } from '../config/decision-policy.js';
import type { StartupInputs } from './project.js';

/** Describe the same resolved graph used by admission, including return edges. */
export function workflowSequence({ config, project }: StartupInputs): string {
  if (config.t3?.management && !project.workflow?.management) return 'T3 management admits the owner-selected issue. The task workflow runs implementation, exact CI, independent review and acceptance, then checks delivery admission.';
  const model = readWorkflow(config, project);
  const prefix = managementRouteGuidance(project) ?? 'Assign only when task-status shows no pending publication. ';
  if (!model) {
    const decisions = project.githubReadiness ? Object.entries(decisionsFor(project.githubReadiness)) : [];
    return prefix + `Configured decisions in prerequisite order: ${decisions.map(([name, policy]) => `${name} (${policy.roles.join(', ')})`).join(' → ') || 'none'}. Deliver after all required configured outcomes pass.`;
  }
  return prefix + `Workflow starts at ${model.initial}. ` + workflowStages(model).map(stage =>
    `${stage.id} (${stage.roles.join(', ') || ('check' in stage.owner ? stage.owner.check : '—')}): entry ${(stage.entry ?? []).join('; ')}; requires ${stage.requires.map(row => row.id).join(', ') || 'none'}; output ${stage.output ?? 'as configured'}; criteria ${stage.criteria.map(row => row.id).join(', ') || 'none'}; ${stage.terminal ? 'terminal' : stage.transitions.map(edge => `${edge.to} when ${edge.when}`).join('; ')}`,
  ).join('. ') + '. Follow task-status for the current stage and prerequisites; deliver after all required configured outcomes pass.';
}

function managementRouteGuidance(project: StartupInputs['project']) {
  const management = project.workflow?.management;
  if (!management) return undefined;
  const schedules = Object.entries(management.schedules).map(([id, schedule]) => {
    const report = schedule.reportTo ? `, reports to ${schedule.reportTo}` : '';
    return `${id} runs ${schedule.run} every ${schedule.every} in a ${schedule.session} session${report}`;
  });
  return `Management entrypoint ${management.entrypoint}. READY assignment ${project.workflow!.entry!.roles[0]}. Task blockers go to ${management.escalations.taskBlocked}. Schedules ${schedules.join('; ') || 'none'}. `;
}

/** A decision before CI needs the implementation result before that decision. */
export function resultPublication({ config, project }: StartupInputs): string {
  const model = readWorkflow(config, project);
  if (project.workflow?.management && reviewBeforeCi(project)) {
    return 'Publish task-impl for the current PR head. The workflow starts or reuses exact-candidate CI at registration. Independent review may proceed while CI runs. Delivery requires both results for the current revision.';
  }
  if (model && !project.workflow?.management) {
    const stages = workflowStages(model);
    const decision = stages.findIndex(stage => 'decision' in stage.owner);
    const ci = stages.findIndex(stage => stage.criteria.some(row => row.source === 'ci'));
    if (decision >= 0 && ci > decision) return 'Publish task-impl for the configured result stage before independent decisions; observe CI when task-status reaches its configured stage.';
    const review = decisionStage(model, 'review');
    if (review && !review.requires.some(row => row.source === 'ci')) return 'After the local gate and push, publish task-impl for the current PR head. Check exact-SHA CI and dispatch once if suggested. Independent review may proceed while CI runs; delivery requires both current-head approval and green current-base CI.';
  }
  return 'After the local gate and push, publish task-impl for the current PR head. Check exact-SHA CI and dispatch once if suggested, then yield while CI is pending. Independent review requires the current result and green CI.';
}

/** Gate-only evidence names only decisions present in the resolved process. */
export function acEvidenceGuidance({ config, project }: StartupInputs): string {
  const policies = project.githubReadiness ? decisionsFor(project.githubReadiness) : {};
  const model = readWorkflow(config, project);
  const decisions = model ? workflowStages(model).flatMap(stage => 'decision' in stage.owner ? [policies[stage.owner.decision]] : []) : Object.values(policies);
  const gates = ['CI green', ...new Set(decisions.map(policy => policy.guidance === 'product' ? 'product acceptance' : 'independent review'))].join('; ');
  return `For a gate-only "${gates}" AC, task-impl --ac-evidence: status in-progress; remaining "[gates] ${gates}". Unmarked pending rows stay unchanged; keep post-landing live work unmarked.`;
}
