import { taskMetadataText as text } from '../model/task-metadata-text.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { z } from 'zod';
import { type Actor } from '../config/authorization.js';
import { type BodyState } from './github-body.js';
import { requirements } from './github-requirements.js';
import { type ReadinessConfig } from '../pr/pr-observation.js';
import { observeTask } from '../task/task-observation.js';

const legacyThreadBindingSchema = z.object({ threadId: text });

export function initialState(config: ReadinessConfig, actor: Actor, issue: number, body: string, url: string, now: string, allowAssign: boolean, allowRelease: boolean): BodyState {
  const observed = observeTask(config, issue);
  const assignments = observed.records.filter(r => r.record.kind === 'assignment');
  if (assignments.length > 1) throw new Error('Legacy ownership is ambiguous; no migration');
  const entry = assignments[0];
  const assignment = entry?.record;
  const related = observed.records.filter(r => 'assignmentRequestId' in r.record && r.record.assignmentRequestId === assignment?.requestId && r.record.owner === assignment?.owner && r.record.workCycle === assignment?.workCycle);
  const binding = related.findLast(r => r.record.kind === 'binding-receipt');
  validateLegacyOwner(assignment, binding, url, actor, allowAssign, allowRelease);
  const old = related.findLast(r => r.record.kind === 'requirements-reconcile') ?? entry;
  const oldRequirements = old?.record.kind === 'requirements-reconcile' || old?.record.kind === 'assignment' ? old.record.requirements : null;
  return { schemaVersion: 1, version: 1, issue: url, updatedAt: now, requirements: requirements(body, config.taskSections),
    assignment: assignment?.kind === 'assignment' ? { id: assignment.requestId, owner: assignment.owner, role: assignment.role, sessionId: legacyThreadBindingSchema.parse(binding!.record).threadId,
      workCycle: assignment.workCycle, scope: ['P8-IMPLEMENTATION'], reference: entry.url, at: entry.timestamp, active: true } : null,
    binding: binding?.record.kind === 'binding-receipt' ? { threadId: binding.record.threadId, link: binding.record.link, reference: binding.url } : null,
    progress: null, decisionAssignments: [], decisions: [], requirementsHistory: oldRequirements ? [{ requirements: oldRequirements, reference: old!.url, at: old!.timestamp }] : [],
    legacy: { disposition: 'historical-provenance-only', references: [...new Set(observed.records.map(r => r.url))] }, requests: [] };
}

type LegacyRecord = ReturnType<typeof observeTask>['records'][number];
function validateLegacyOwner(assignment: LegacyRecord['record'] | undefined, binding: LegacyRecord | undefined, url: string, actor: Actor, allowAssign: boolean, allowRelease: boolean) {
  if (assignment?.kind === 'assignment') {
    if (repositoryAlias(assignment.issue) !== repositoryAlias(url) || binding?.record.kind !== 'binding-receipt' || (!allowRelease && (assignment.role !== actor.role || binding.record.threadId !== actor.sessionId))) throw new Error('Legacy migration requires the actual existing owner role/session binding');
  } else if (!allowAssign) throw new Error('Active GitHub assignment ownership required');
}
