import { resolvePolicies } from './policy-resolve.js';
import { createHash } from 'node:crypto';
import type { FactoryConfig } from './config.js';
import { deliveryExecution } from './delivery-config.js';
import { z } from 'zod';

const deliveryProjectionSchema = z.strictObject({
  strategy: z.enum(['serial', 'batch']).nullable(), mode: z.enum(['serial', 'batch']), batchMax: z.number().int().positive(),
});
const snapshotSchema = z.strictObject({ revision: z.string(), projection: deliveryProjectionSchema });
export const applicationStateSchema = z.strictObject({
  current: snapshotSchema.extend({ before: snapshotSchema.nullable(), recipient: z.strictObject({ role: z.string(), threadId: z.string().nullable() }), rule: z.string() }),
  pending: z.array(z.strictObject({ role: z.string(), threadId: z.string().nullable() })),
  latestConsumedRevision: z.string().nullable(),
});
export type ApplicationState = z.infer<typeof applicationStateSchema>;

/** This allowlist contains no executable argv, credentials or arbitrary config values. */
function deliveryProjection(config: FactoryConfig, project: string) {
  const delivery = config.projects[project].delivery;
  const execution = deliveryExecution(delivery);
  const batchMax = delivery.freshness === 'head-contains-base' ? 1 : execution.batchMax;
  return { strategy: delivery.strategy ?? null, mode: (batchMax > 1 ? 'batch' : 'serial') as 'serial' | 'batch', batchMax };
}

/** Revision identities describe only safe delivery policy, never a full-config hash. */
export function applicationSnapshot(config: FactoryConfig, project: string) {
  const projection = deliveryProjection(config, project);
  return { revision: createHash('sha256').update(JSON.stringify(projection)).digest('hex'), projection };
}

export function reconcileApplication(config: FactoryConfig, project: string, previous?: ApplicationState): ApplicationState {
  const snapshot = applicationSnapshot(config, project);
  const role = config.topology.coordinator;
  const threadId = config.projects[project].scheduling?.threads[role] ?? null;
  const recipient = { role, threadId };
  const ruleConfig = structuredClone(config);
  ruleConfig.projects[project].delivery = { ...config.projects[project].delivery, strategy: snapshot.projection.mode };
  const rule = resolvePolicies(ruleConfig, project, { role, verb: 'deliver-queue', point: 'turn' }).find(line => line.startsWith('delivery-batching:')) ?? '';
  if (previous?.current.revision === snapshot.revision) {
    const changedRoute = JSON.stringify(previous.current.recipient) !== JSON.stringify(recipient);
    return { ...previous, current: { ...previous.current, recipient, rule }, pending: changedRoute || previous.pending.length ? [recipient] : [] };
  }
  const before = previous ? (previous.latestConsumedRevision === previous.current.revision
    ? { revision: previous.current.revision, projection: previous.current.projection } : previous.current.before) : null;
  return { current: { ...snapshot, before, recipient, rule }, pending: before?.revision === snapshot.revision ? [] : [{ role, threadId }], latestConsumedRevision: previous?.latestConsumedRevision ?? null };
}

export function applicationReport(project: string, state: ApplicationState) {
  const { current, latestConsumedRevision } = state;
  const consumed = latestConsumedRevision === current.revision;
  const before = current.before;
  return {
    kind: 'config-application', project, revision: current.revision,
    change: { key: 'delivery.strategy', oldEffective: before?.projection.strategy ?? null,
      oldEffectiveMode: before?.projection.mode ?? null, oldEffectiveBasisRevision: before?.revision ?? null,
      newDesired: current.projection.strategy, mode: current.projection.mode, batchMax: current.projection.batchMax,
      component: 'deliver-queue', applicationStatus: consumed ? 'consumed' : 'ready-for-next-invocation', restartRequired: false,
      baselineStatus: before ? 'observed' : 'unknown' },
    queueConsumption: { latestRevision: latestConsumedRevision, status: consumed ? 'observed' : 'pending' },
    announcement: { status: state.pending.length ? 'pending' : before?.revision === current.revision ? 'not-required' : 'queued', pending: state.pending,
      next: state.pending.length ? 'Verify configured scheduling.threads for the topology coordinator and scheduling.command, then retry config apply with the same selected --project and --config; uncertain delivery may duplicate this revision.' : null },
    rule: current.rule,
    hint: `Next deliver-queue: use ${current.projection.mode}, ${current.projection.batchMax} decided PR(s) per candidate CI. Refresh the delivery-batching rule before the next action; preserve active action snapshots.`,
  };
}

export function renderApplication(report: ReturnType<typeof applicationReport>) {
  const c = report.change;
  return `${c.oldEffectiveBasisRevision === report.revision ? 'config-revision' : 'config-changed'} ${report.revision} · ${c.key}: ${c.baselineStatus === 'unknown' ? 'unknown' : JSON.stringify(c.oldEffective)} -> ${JSON.stringify(c.newDesired)}; ${c.component}: ${c.applicationStatus}; queue-consumed ${report.queueConsumption.latestRevision ?? 'unknown'} (${report.queueConsumption.status}); announcement ${report.announcement.status}; restart not required. ${report.hint} ${report.rule}${report.announcement.next ? ' ' + report.announcement.next : ''}\n`;
}
