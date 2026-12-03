import type { FactoryConfig } from '../../config/config.js';
import { resolveBinding } from '../../config/state/bindings.js';

import { selectedConfigSource } from '../../config/source.js';
import { managementKey, readManagement } from '../../runtime/management-state.js';
import { readT3WorkflowSteps } from '../../runtime/t3-workflow-steps.js';
import { workflowRole } from '../../runtime/workflow-role.js';

function readJournal(run: unknown, steps: string[]) {
  if (typeof run !== 'string') return null;
  try { return readT3WorkflowSteps(run, steps); }
  catch { return null; } // Standalone observations remain available if the T3 journal cannot be read.
}

function managementBindings(config: FactoryConfig, audience: string[]) {
  const bindings = new Map<string, ReturnType<typeof resolveBinding>>();
  const path = selectedConfigSource(config);
  if (!path || !config.workflow?.management) return bindings;
  const roles = new Map([[workflowRole(config, 'task.assign'), 'coordinator-briefing'],
    [config.topology.entrypoint, 'supervisor-briefing']]);
  if (!audience.some(role => roles.has(role))) return bindings;
  const run = readManagement(config, path, database =>
    database.prepare('SELECT run FROM management_run WHERE key = ?').get(managementKey(path))?.run);
  const journal = readJournal(run, [...roles.values()]);
  for (const role of audience) {
    const name = roles.get(role);
    if (!name) continue;
    const receipt = journal?.run?.workflow === 'i247-management'
      ? journal.steps.find(step => step.name === name && step.kind === 'agent' && step.status === 'completed' && step.environmentId === null)
      : undefined;
    const threadId = typeof receipt?.threadId === 'string' ? receipt.threadId : undefined;
    bindings.set(role, { key: role, threadId, stateStatus: 'available', provenance: threadId ? 'T3 management receipt' : 'unresolved',
      registered: null, mismatch: false, liveness: 'unknown', recovery: threadId ? null : 'Wait for the current local management role briefing receipt' });
  }
  return bindings;
}

/** Standalone subjects derive identity from the configured audience. */
export function observationSubjects(config: FactoryConfig) {
  const audience = observationAudience(config, config.sensors?.['thread-observation']?.audience ?? []);
  const managed = managementBindings(config, audience);
  return [...new Set(audience)].map(role => ({
    role, key: role, placement: config.topology.actors[role],
    recipientRole: null, recipientThreadId: null, binding: managed.get(role) ?? resolveBinding(config, role),
  }));
}

export function observationAudience(config: FactoryConfig, audience: string[]) {
  return audience.filter(role => Object.hasOwn(config.topology.actors, role)
    && config.topology.actors[role].placement === 'standalone');
}
