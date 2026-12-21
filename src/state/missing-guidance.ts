import { hostGuidance } from '../ade/guidance.js';
import type { Caller } from '../ade/caller.js';
import type { FactoryConfig } from '../config/config.js';
import { resolveBinding } from '../config/state/bindings.js';
import { invocationConfigFlag } from '../config/source.js';
import { stateLocation } from '../config/state/path.js';
import { findingAreas } from '../findings/local-areas.js';
import { quote } from '../onboarding/process.js';
import { threadObservationAreas } from '../sensors/thread-observation/retention.js';
import { needsVerifiedWriter, writerBootstrap } from '../task/writer-release.js';
import { observeMissingState } from './missing-observations.js';

type Continuation = { next: string; command?: string; authority?: string };
type Observations = ReturnType<typeof observeMissingState>;

export function stateCommand(config: FactoryConfig, verb: string, launcher = process.env.I247_INVOKED_LAUNCHER) {
  return `${launcher ? quote(launcher) : 'i247'} state ${verb}${invocationConfigFlag(config)}`;
}

function initialization(config: FactoryConfig, obs: Observations, caller?: Caller, backend = caller?.backend): Continuation {
  try { stateLocation(config, true); }
  catch (error) { return { next: `Resolve the state location before initialization. ${String(error)}` }; }
  const roles = Object.entries(config.roles).filter(([, role]) => role.permissions.includes('config.operational')).map(([id]) => id);
  const verifiedRole = caller?.backend && caller.backend === backend && roles.find(role => {
    const binding = resolveBinding(config, role);
    return !binding.mismatch && binding.session?.backend === caller.backend && binding.session.sessionId === caller.sessionId;
  });
  const preferredRole = roles.includes(config.topology.entrypoint) ? config.topology.entrypoint : roles[0];
  const role = verifiedRole || preferredRole;
  if (!role) return { next: 'Identify the configured operator with config.operational before initializing this installation.' };
  const session = verifiedRole ? caller!.sessionId! : hostGuidance(backend).session;
  const args = `--role ${quote(role)} --session ${quote(session)} --value ${quote(`acknowledge-unknown:${config.id}`)}`;
  const authority = verifiedRole ? `Verified current session ${session} for ${role}.`
    : `Use the configured ${role} operator with config.operational. Obtain ${session} from ${sessionReadback(backend)} and substitute it only if authorized for that role. Use the existing setup authorization.`;
  const next = `Initialize state in ${obs.directory.path} using the authorized ${role} session.`;
  return { ...initializationCommand(config, args, next), authority };
}

function initializationCommand(config: FactoryConfig, args: string, next: string): Continuation {
  if (config.githubReadiness?.testFixture || !needsVerifiedWriter()) {
    return { next, command: `${stateCommand(config, 'initialize')} ${args}` };
  }
  const selector = invocationConfigFlag(config);
  const { root, launcher, install, alternative } = writerBootstrap(selector);
  if (launcher) return { next: [next, alternative].filter(Boolean).join('\n'), command: `${stateCommand(config, 'initialize', launcher)} ${args}` };
  const follow = `Install a verified runtime at ${root}. Then use the installer-reported Launcher to run: state initialize${selector} ${args}`;
  return {
    next: [follow, alternative].filter(Boolean).join('\n'),
    command: install,
  };
}

function sessionReadback(backend: Caller['backend'] | undefined) {
  if (backend === 'orca') return 'the live native Orca chat (read caller.orcaSessionId in Orca status)';
  if (backend === 't3') return 'the live T3 chat (read its actual thread ID in T3)';
  return 'the live host chat session readback';
}

function continuation(config: FactoryConfig, obs: Observations, caller?: Caller, backend?: Caller['backend']): Continuation {
  const [active, snapshot, original] = obs.paths;
  const empty = obs.directory.status === 'not found' || obs.directory.reason === 'empty';
  const clear = empty && active.status === 'not found' && original.status === 'not found';
  if (clear && snapshot.status === 'not found') return initialization(config, obs, caller, backend);
  if (clear && snapshot.identity?.status === 'matches' && !snapshot.reason) return {
    next: 'Preview recovery from the verified snapshot.', command: `${stateCommand(config, 'restore')} --value ${quote(snapshot.path)}`,
  };
  return {
    next: 'Inspect the observed paths and selected config, then decide which state to use within your existing authorization. Preserve originals, STOP and outstanding obligations.',
    command: stateCommand(config, 'check'),
  };
}

export function missingStateGuidance(config: FactoryConfig, caller?: Caller, backend?: Caller['backend']) {
  const observations = observeMissingState(config, [...findingAreas(), ...threadObservationAreas()]);
  return { ...observations, ...continuation(config, observations, caller, backend) };
}

export function renderMissingState(report: ReturnType<typeof missingStateGuidance>) {
  const { config, directory, paths, authority, next, command } = report;
  return [`Config: ${config ?? 'unverified'}`, `State directory: ${directory.path} (${directory.status}${directory.reason ? `, ${directory.reason}` : ''})`,
    ...paths.map(({ path, status, reason, identity }) => `Checked ${path} — ${[status, reason, identity && `identity ${identity.status}`, identity?.reason].filter(Boolean).join(' · ')}`),
    authority, `Next: ${next}`, command].filter(Boolean).join('\n');
}

export function holdGuidance({ recovery, stop, maintenance }: Pick<ReturnType<typeof import('../config/state/context.js').stateContext>, 'recovery' | 'stop' | 'maintenance'>) {
  if (maintenance) return 'Resume the recorded maintenance operation before starting new work.';
  if (recovery?.hold && recovery.status === 'unknown') {
    return 'Observe existing obligations and writer/guard inventory. Reconcile with state reconcile using source evidence and the authorized operator session. Record OWNER resume only when explicitly instructed.';
  }
  if (recovery?.hold || stop?.active) return 'Preserve the hold until an explicit OWNER resume can be recorded with state resume.';
}
