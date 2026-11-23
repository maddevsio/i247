import { resolveBinding } from './state/bindings.js';
import { resolvePolicies } from './policy-resolve.js';
import { createHash } from 'node:crypto';
import type { FactoryConfig } from './config.js';
import { deliveryExecution } from './delivery-config.js';
import { deliveryStageRoles, readWorkflow } from './workflow.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import type { ApplicationState } from './state/application-schema.js';
export { applicationStateSchema } from './state/application-schema.js';
export type { ApplicationState } from './state/application-schema.js';

/** This allowlist contains no executable argv, credentials or arbitrary config values. */
function deliveryProjection(config: FactoryConfig) {

  const delivery = config.delivery;
  const execution = deliveryExecution(delivery);
  const batchMax = delivery.freshness === 'head-contains-base' ? 1 : execution.batchMax;
  return { strategy: delivery.strategy ?? null, mode: (batchMax > 1 ? 'batch' : 'serial') as 'serial' | 'batch', batchMax };
}

/** Revision identities describe only safe delivery policy, never a full-config hash. */
export function applicationSnapshot(config: FactoryConfig) {
  const projection = deliveryProjection(config);
  return { revision: createHash('sha256').update(JSON.stringify(projection)).digest('hex'), projection };
}

function announcementRecipient(config: FactoryConfig) {
  const workflow = readWorkflow(config, config);
  const roles = workflow ? deliveryStageRoles(workflow) : [];
  if (roles.length !== 1) throw new VerbRefusal(`${roles.length ? 'Ambiguous' : 'Missing'} workflow delivery recipient${roles.length ? ': ' + roles.join(', ') : ''}; configure one explicit delivery stage owner before config apply`);
  const role = roles[0];
  const permissions = config.roles[role]?.permissions;
  if (!permissions?.includes('github.update') || !permissions.includes('delivery.execute')) throw new VerbRefusal(`Workflow delivery recipient ${role} requires github.update and delivery.execute; routing grants no authority`);
  const threadId = resolveBinding(config, role).threadId ?? null;
  return { role, threadId };
}

export function reconcileApplication(config: FactoryConfig, previous?: ApplicationState): ApplicationState {
  const snapshot = applicationSnapshot(config);
  const recipient = announcementRecipient(config);
  const { role, threadId } = recipient;
  const ruleConfig = structuredClone(config);
  ruleConfig.delivery = { ...config.delivery, strategy: snapshot.projection.mode };
  const rule = resolvePolicies(ruleConfig, { role, verb: 'deliver-queue', point: 'turn' }).find(line => line.startsWith('delivery-batching:')) ?? '';
  if (previous?.current.revision === snapshot.revision) {
    const changedRoute = JSON.stringify(previous.current.recipient) !== JSON.stringify(recipient);
    return { ...previous, current: { ...previous.current, recipient, rule }, pending: changedRoute || previous.pending.length ? [recipient] : [] };
  }
  const before = previous?.current.before ?? null;
  const consumed = previous && previous.latestConsumedRevision === previous.current.revision;
  const baseline = consumed ? { revision: previous.current.revision, projection: previous.current.projection } : before;
  return { current: { ...snapshot, before: baseline, recipient, rule }, pending: baseline?.revision === snapshot.revision ? [] : [{ role, threadId }], latestConsumedRevision: previous?.latestConsumedRevision ?? null };
}

export function applicationReport(project: string, state: ApplicationState) {
  const { current, latestConsumedRevision } = state;
  const consumed = latestConsumedRevision === current.revision;
  const before = current.before;
  const completedAnnouncement = before?.revision === current.revision ? 'not-required' : 'queued';
  return {
    kind: 'config-application', project, revision: current.revision,
    change: { key: 'delivery.strategy', oldEffective: before?.projection.strategy ?? null,
      oldEffectiveMode: before?.projection.mode ?? null, oldEffectiveBasisRevision: before?.revision ?? null,
      newDesired: current.projection.strategy, mode: current.projection.mode, batchMax: current.projection.batchMax,
      component: 'deliver-queue', applicationStatus: consumed ? 'consumed' : 'ready-for-next-invocation', restartRequired: false,
      baselineStatus: before ? 'observed' : 'unknown' },
    queueConsumption: { latestRevision: latestConsumedRevision, status: consumed ? 'observed' : 'pending' },
    announcement: { status: state.pending.length ? 'pending' : completedAnnouncement, pending: state.pending,
      next: state.pending.length ? `Observe/register the explicit delivery recipient ${current.recipient.role} with state bind, inspect deliberate pin mismatches and scheduling.command, then retry config apply with the same selected --config; uncertain delivery may duplicate this revision.` : null },
    rule: current.rule,
    hint: `Next deliver-queue: use ${current.projection.mode}, ${current.projection.batchMax} decided PR(s) per candidate CI. Refresh the delivery-batching rule before the next action; preserve active action snapshots.`,
  };
}

export function renderApplication(report: ReturnType<typeof applicationReport>) {
  const c = report.change;
  return `${c.oldEffectiveBasisRevision === report.revision ? 'config-revision' : 'config-changed'} ${report.revision} · ${c.key}: ${c.baselineStatus === 'unknown' ? 'unknown' : JSON.stringify(c.oldEffective)} -> ${JSON.stringify(c.newDesired)}; ${c.component}: ${c.applicationStatus}; queue-consumed ${report.queueConsumption.latestRevision ?? 'unknown'} (${report.queueConsumption.status}); announcement ${report.announcement.status}; restart not required. ${report.hint} ${report.rule}${report.announcement.next ? ' ' + report.announcement.next : ''}\n`;
}
