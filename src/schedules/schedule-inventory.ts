import { isDeepStrictEqual } from 'node:util';
import { transferSchedule, type ScheduleDeclaration } from '../config/schedule-config.js';
import { resolveScheduleDeclarations } from '../config/validation.js';
import type { FactoryConfig } from '../config/config.js';
import type { CoreState } from '../config/state/schema.js';
import type { resolveBinding } from '../config/state/bindings.js';
import type { ScheduleObservation } from '../config/state/schema.js';
import { effectiveScheduleRevision } from './schedule-revision.js';

/** Read projection of actual host receipts, not another persisted state or scheduler. */
export type { ScheduleObservation } from '../config/state/schema.js';
type Binding = ReturnType<typeof resolveBinding>;
export type ScheduleInventoryContext = Readonly<{
  core: Pick<CoreState, 'installation' | 'configuration' | 'stop' | 'pending' | 'resolutions' | 'lifecycle' | 'recovery'> | null;
  bindings: Readonly<Record<string, Binding>>;
  observations: readonly ScheduleObservation[];
  availability: 'observed' | 'unavailable';
  planningBackend?: 't3' | 'orca';
}>;
type Config = Pick<FactoryConfig, 'id' | 'roles' | 'topology' | 'context' | 'scheduling' | 'sensors' | 'capacity' | 'policy' | 'language'>;

/** Accept the existing topology, binding resolver results and core observations without reading or writing them. */
export function scheduleInventory(config: Config, declarations: unknown, context: ScheduleInventoryContext) {
  const desired = resolveScheduleDeclarations(config, declarations);
  const core = context.core?.installation.project === config.id ? context.core : null;
  return { project: config.id, installationId: core?.installation.id ?? null, available: context.availability === 'observed' && core?.lifecycle === 'initialized' && !core.recovery.hold,
    audience: [...new Set(Object.values(desired).flatMap(entry => [entry.owner, ...entry.audience]))],
    revision: core?.configuration.desired ?? null,
    schedules: Object.entries(desired).map(([id, declared]) => {
      const entry = effectiveDeclaration(config, id, declared, context);
      const backend = entry.backend === 'ade'
        ? context.planningBackend ?? context.bindings[entry.audience[0]]?.session?.backend
        : entry.backend;
      const observations = core ? context.observations.filter(value => value.installationId === core.installation.id
        && value.scheduleId === id && value.backend === backend) : [];
      const completed = entry.timing.kind === 'once' && observations.some(value => isDeepStrictEqual(value.timing, entry.timing) && completedOnce(value, core!));
      const mandatory = entry.timing.kind === 'once' && observations.some(value => value.obligationId
        && core!.pending.some(pending => pending.id === value.obligationId));
      const expected = expectedScheduleState(core, entry.enabled, completed, mandatory);
      return { id, desired: entry, ...(entry.backend === 'ade' && { effectiveBackend: backend ?? null }),
        ...(entry !== declared && { declaredBackend: declared.backend }), expected, mandatory, expectedRevision: effectiveScheduleRevision(config, entry),
        owner: bindingFor(entry.owner, context.bindings, backend),
        recipients: entry.audience.map(role => bindingFor(role, context.bindings, backend)),
        observations: observations.map(value => publicObservation(value, entry.audience)), procedure: procedure(entry, config, backend),
      };
    }) };
}

function effectiveDeclaration(config: Config, id: string, declared: ScheduleDeclaration, context: ScheduleInventoryContext) {
  if (declared.backend === 'ade' || declared.backend === 'i247') return declared;
  const backend = context.bindings[declared.audience[0]]?.session?.backend;
  if (!backend || backend === declared.backend) return declared;
  const candidate = transferSchedule(declared);
  if (!candidate) return declared;
  const revision = effectiveScheduleRevision(config, candidate);
  return context.observations.some(row => row.installationId === context.core?.installation.id && row.scheduleId === id && row.backend === backend
    && row.configAdeOverride && row.acceptedRevision === revision) ? candidate : declared;
}

function expectedScheduleState(core: ScheduleInventoryContext['core'], enabled: boolean, completed: boolean, mandatory: boolean): 'unknown' | 'completed' | 'disabled' | 'stopped' | 'enabled' {
  if (!core || core.lifecycle !== 'initialized' || core.recovery.hold) return 'unknown';
  if (completed) return 'completed';
  if (!enabled) return 'disabled';
  return core.stop?.active && !mandatory ? 'stopped' : 'enabled';
}

function publicObservation(value: ScheduleObservation, audience: readonly string[]): ScheduleObservation {
  return { installationId: value.installationId, scheduleId: value.scheduleId, backend: value.backend,
    schedulerId: value.schedulerId, observedAt: value.observedAt, source: value.source, availability: value.availability,
    ...(value.configAdeOverride && { configAdeOverride: true as const }),
    ...(value.processInstance === undefined ? {} : { processInstance: value.processInstance }),
    ...(value.invocation === undefined ? {} : { invocation: { ...value.invocation } }),
    enabled: value.enabled, nextRunAt: value.nextRunAt, ownerSession: value.ownerSession,
    recipients: Object.fromEntries(audience.filter(role => Object.hasOwn(value.recipients, role)).map(role => [role, value.recipients[role]])),
    acceptedRevision: value.acceptedRevision,
    ...(value.completedAt === undefined ? {} : { completedAt: value.completedAt }),
    ...(value.obligationId === undefined ? {} : { obligationId: value.obligationId }),
    timing: value.timing && structuredClone(value.timing), contents: value.contents && publicContents(value.contents),
    ...(value.lastAttempt === undefined ? {} : { lastAttempt: { at: value.lastAttempt.at, result: value.lastAttempt.result } }) };
}

function publicContents(contents: NonNullable<ScheduleObservation['contents']>): NonNullable<ScheduleObservation['contents']> {
  if (contents.kind === 'prompt') return { kind: 'prompt', prompt: contents.prompt };
  if (contents.kind === 'context') return { kind: 'context', reference: contents.reference };
  return { kind: 'sensors', sensors: [...contents.sensors], condition: contents.condition };
}

function bindingFor(role: string, bindings: ScheduleInventoryContext['bindings'], backend: ScheduleObservation['backend'] | undefined) {
  const binding = Object.hasOwn(bindings, role) ? bindings[role] : undefined;
  if (!binding) return { role, route: 'session', threadId: null, provenance: 'unresolved',
    mismatch: false, stale: false, stateAvailable: false };
  const session = backend === 't3' ? undefined : binding.session;
  return { role, route: 'session', threadId: session?.sessionId ?? binding.threadId ?? null,
    ...(session?.backend === 'orca' && { backend: session.backend }), provenance: binding.provenance,
    mismatch: binding.mismatch, stale: binding.registered?.status === 'stale', stateAvailable: binding.stateStatus === 'available' };
}

export function completedOnce(observation: ScheduleObservation, core: NonNullable<ScheduleInventoryContext['core']>) {
  if (observation.obligationId) return core.resolutions?.[observation.obligationId]?.disposition === 'observed-resolved'
    && !core.pending.some(value => value.id === observation.obligationId);
  return observation.availability === 'observed' && observation.completedAt !== undefined
    && Number.isFinite(Date.parse(observation.completedAt)) && observation.lastAttempt?.result === 'success';
}

function procedure(entry: ScheduleDeclaration, config: Config, backend: ScheduleObservation['backend'] | undefined) {
  if (entry.backend === 'i247') return { modelInput: null,
    steps: ['Use the existing i247 schedule run/loop after reconciliation; do not start a second loop.'] };
  if (entry.backend === 'orca') return { modelInput: entry.contents.prompt,
    steps: ['Apply the native Orca timer against the verified bot chat binding.'] };
  if (entry.backend === 'ade' && backend !== 't3') return { modelInput: entry.contents.prompt,
    steps: ['Use startup from the selected ADE to verify the native timer and bind the role chat.'] };
  const modelInput = entry.contents.kind === 'prompt' ? entry.contents.prompt
    : `Use configured context ${entry.contents.reference}: ${config.context[entry.contents.reference]}`;
  return { modelInput, steps: [
    'Observe existing T3 scheduled tasks and current recipient bindings before creating or changing anything.',
    'If the existing task matches the recipient, cadence, prompt and enabled intent, reuse it and verify its receipt without changing it.',
    'If one existing task needs correction, update the observed scheduledTaskId. Reconcile unresolved or duplicate bindings before creating anything.',
    'Only after confirming there is no existing task for this schedule, use schedule_task in the verified recipient thread with bindToCurrentThread=true.',
    'Read back actual task ID, boundThreadId, cadence, prompt, enabled and nextRunAt; register that receipt in installation state.',
  ] };
}

export type ScheduleInventory = ReturnType<typeof scheduleInventory>;
