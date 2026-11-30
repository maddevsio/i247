import { policyStorageRevision } from '../config/state/workflow-migrations.js';
import type { FactoryConfig } from '../config/config.js';
import { applyWorkflowPolicy, readWorkflowPolicy } from '../config/state/workflow-policy.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { readManagement } from './management-state.js';

export function activeManagementPolicy(config: FactoryConfig, path: string, revision?: number, briefing = false) {
  const active = readManagement(config, path, (database, stored) =>
    stored >= policyStorageRevision ? readWorkflowPolicy(database, revision) : null,
  briefing ? 1 : policyStorageRevision);
  if (revision !== undefined && !active) throw new VerbRefusal('The pinned T3 policy revision is unavailable in this installation.');
  return active;
}

export function activeManagementConfig(config: FactoryConfig, path: string, pinned?: string, briefing = false) {
  if (pinned !== undefined && !/^[1-9]\d*$/.test(pinned)) throw new VerbRefusal('Invalid pinned T3 policy revision.');
  const active = activeManagementPolicy(config, path, pinned === undefined ? undefined : Number(pinned), briefing && pinned === undefined);
  return active
    ? { config: applyWorkflowPolicy(config, active), revision: active.revision, above: active.above }
    : { config, revision: null, above: null };
}
