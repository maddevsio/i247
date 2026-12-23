import { portableOrcaReceipt } from '../ade/orca/portable-schedule.js';
import { orcaScheduleExecutable } from '../ade/orca/schedule-host.js';
import { projectConfigADE } from '../onboarding/startup-native.js';
import type { PortableDeclaration } from '../config/schedule-config.js';
import type { CoreState } from '../config/state/schema.js';
import { saveObservation } from './schedule-observations.js';
import { applyOrcaSchedule, renderOrcaApply, requireOrcaIntervalCron } from '../ade/orca/schedule.js';
import { requireRetiredOwners } from './schedule-retirement.js';
import type { CliContext } from '../cli/input.js';
import { authorize } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { resolveBinding } from '../config/state/bindings.js';
import { coreStore } from '../config/state/core-store.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { applyT3Schedule, renderT3Schedule, selectT3Schedule } from '../ade/t3/schedule-reconcile.js';

function applyIdentity(values: CliContext['values']) {
  const { config: path, id, role, session } = values;
  if (!path || !id || !role || !session || values['input-file'] || values['dry-run'] || values['tick-seconds']) {
    throw new VerbRefusal('schedule apply requires --id, trusted --role and --session; use no receipt or loop options.');
  }
  return { path, id, role, session };
}

function requireOwner(config: FactoryConfig, role: string, session: string, owner: string, backend: 'orca' | 't3') {
  if (owner !== role) throw new VerbRefusal('Only the declared schedule owner may apply it.');
  const caller = resolveBinding(config, role);
  const actual = backend === 't3' ? caller.threadId : caller.session?.sessionId;
  if (actual !== session || caller.mismatch || caller.registered?.status === 'stale') {
    throw new VerbRefusal('Observe and reconcile the current owner session before applying a native schedule.');
  }
}

export async function applyScheduleCli(config: FactoryConfig, values: CliContext['values'], output: CliContext['output']) {
  const { path, id, role, session } = applyIdentity(values);
  authorize(config, { role, sessionId: session }, 'config.operational');
  const declared = config.scheduling?.schedules[id];
  const desired = values['override-config-ade'] ? overrideDeclaration(config, id, role) : declared;
  if (desired?.backend === 'orca') {
    requireOwner(config, role, session, desired.owner, 'orca');
    requireReleasedWriter(config.githubReadiness?.testFixture === true, path);
    const result = await applyOrcaSchedule(config, id, desired, session);
    output(result ?? null, () => renderOrcaApply(result));
    return;
  }
  if (desired?.backend === 'ade') {
    requireReleasedWriter(config.githubReadiness?.testFixture === true, path);
    const backend = resolveBinding(config, role).session?.backend;
    const selected = desired === declared || !backend ? config : projectConfigADE(config, backend);
    await applyPortable(selected, id, desired, { role, session, overridden: declared?.backend !== 'ade' }, output);
    return;
  }
  return applyExplicitT3(config, { id, role, session, path }, output);
}

async function applyExplicitT3(config: FactoryConfig, { id, role, session, path }: ReturnType<typeof applyIdentity>, output: CliContext['output']) {
  const row = selectT3Schedule(config, id);
  requireOwner(config, role, session, row.desired.owner, 't3');
  const state = coreStore(config).read();
  if (state?.lifecycle !== 'initialized' || state.recovery.hold || state.stop?.active) {
    throw new VerbRefusal('T3 schedule apply requires initialized installation state and an explicit release of any recovery or STOP hold.');
  }
  requireReleasedWriter(config.githubReadiness?.testFixture === true, path);
  await requireRetiredOwners(config, state, id, 't3');
  const result = await applyT3Schedule(config, row);
  output(result, () => `${result.action} · ${renderT3Schedule(result)}\n`);
}

function overrideDeclaration(config: FactoryConfig, id: string, role: string) {
  const backend = resolveBinding(config, role).session?.backend;
  if (!backend) throw new VerbRefusal('Verify the actual owner ADE binding before applying the configuration override.');
  return projectConfigADE(config, backend).scheduling?.schedules[id];
}

type Identity = { role: string; session: string; overridden: boolean };

function portableTarget(config: FactoryConfig, desired: PortableDeclaration, actor: Identity) {
  const backend = resolveBinding(config, actor.role).session?.backend;
  const [audience] = desired.audience;
  const recipient = resolveBinding(config, audience);
  if (!backend || recipient.session?.backend !== backend || recipient.mismatch || recipient.registered?.status === 'stale') {
    throw new VerbRefusal('Verify the schedule owner and recipient bindings on the same native ADE.');
  }
  requireOwner(config, actor.role, actor.session, desired.owner, backend);
  return { backend, session: recipient.session.sessionId };
}

function portableState(config: FactoryConfig, id: string, desired: PortableDeclaration, backend: 't3' | 'orca') {
  const state = coreStore(config).read();
  if (!desired.enabled || state?.lifecycle !== 'initialized' || state.recovery.hold || state.stop?.active) {
    throw new VerbRefusal('Portable schedule apply requires enabled intent, initialized state and release of any recovery or STOP hold.');
  }
  if (Object.values(state.schedules ?? {}).some(row => row.scheduleId === id && row.backend !== backend)) {
    throw new VerbRefusal('A foreign backend receipt conflicts with portable schedule apply. Inspect the retained timer.');
  }
  return state;
}

async function applyPortable(config: FactoryConfig, id: string, desired: PortableDeclaration, actor: Identity, output: CliContext['output']) {
  const target = portableTarget(config, desired, actor);
  const state = portableState(config, id, desired, target.backend);
  if (target.backend === 'orca') {
    if (desired.timing.kind === 'interval') requireOrcaIntervalCron(desired.timing.intervalSeconds);
    const receipt = portableOrcaReceipt(config, state, id, desired, actor.session, target.session, orcaScheduleExecutable());
    if (!receipt) throw new VerbRefusal('Orca Workspace Automation readback is incomplete. Follow startup guidance for the same timer and reuse chat.');
    const saved = saveObservation(config, { ...receipt, ...(actor.overridden && { configAdeOverride: true }) }, true);
    output(saved, () => `${id}: verified Orca workspace timer ${receipt.schedulerId} · chat ${target.session}\n`);
    return;
  }
  return applyPortableT3(config, id, state, actor, output);
}

async function applyPortableT3(config: FactoryConfig, id: string, state: CoreState, actor: Identity, output: CliContext['output']) {
  const row = selectT3Schedule(config, id);
  const result = await applyT3Schedule(config, row);
  const task = result.candidates![0].task;
  saveObservation(config, { installationId: state.installation.id, scheduleId: id, backend: 't3', schedulerId: task.id,
    observedAt: new Date().toISOString(), source: 'Verified T3 schedule apply readback', availability: 'observed',
    enabled: task.enabled, nextRunAt: task.nextRunAt ?? null, ownerSession: actor.session,
    recipients: Object.fromEntries(row.recipients.map(recipient => [recipient.role, recipient.threadId!])), acceptedRevision: row.expectedRevision,
    timing: row.desired.timing, contents: row.desired.contents, ...(actor.overridden && { configAdeOverride: true }) }, true);
  output(result, () => `${result.action} · ${renderT3Schedule(result)}\n`);
}
