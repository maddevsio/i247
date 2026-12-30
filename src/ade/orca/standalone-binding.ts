import type { FactoryConfig } from '../../config/config.js';
import { coreStore } from '../../config/state/core-store.js';
import { resolveBinding } from '../../config/state/bindings.js';
import type { Session } from '../../model/session.js';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { observeOrcaChatProfile } from './chat-profile.js';
import { orcaExecutable } from './executable.js';
import { inspectPortableTimer, orcaStartupWorkspace, portableSchedule } from './portable-schedule.js';
import { inspectOrcaStartup } from './startup-observation.js';

export function verifyOrcaStandaloneBinding(config: FactoryConfig, role: string, session: Extract<Session, { backend: 'orca' }>) {
  const configured = Object.hasOwn(config.roles, role) && config.profiles[config.roles[role].profile];
  if (!configured) throw new VerbRefusal(`Orca standalone binding requires a configured role: ${role}`);
  if (session.surface !== 'chat' || session.launchRef) {
    throw new VerbRefusal('Standalone Orca roles require a native chat with no delegated launch reference');
  }
  const cli = orcaExecutable(process.env);
  if (!cli) throw new VerbRefusal('Register the local Orca CLI before verifying a native chat.');
  const host = inspectOrcaStartup(cli);
  const { sessionId } = session;
  const workspace = orcaStartupWorkspace(host, config.root, sessionId);
  if (!workspace.id) throw new VerbRefusal(workspace.next);
  requireUnsharedChat(config, role, sessionId);
  const entry = portableSchedule(config, role);
  if (entry?.[1].enabled) {
    verifyRoleTimer(config, role, sessionId, cli, host, workspace.id, entry);
    return;
  }
  const observed = observeOrcaChatProfile(host, sessionId, workspace.id, configured);
  if (!observed) throw new VerbRefusal(`Verify the exact local chat and its configured provider ${configured.provider} with agent show.`);
  if (!observed.matches) {
    throw new VerbRefusal(`Orca chat profile mismatch: configured ${configured.provider}/${configured.model}. Verify the effective model and profile options before binding.`);
  }
}

function requireUnsharedChat(config: FactoryConfig, role: string, sessionId: string) {
  if (Object.entries(config.topology.actors).some(([peer, actor]) => {
    if (peer === role || actor.placement !== 'standalone') return false;
    const binding = resolveBinding(config, peer).session;
    return binding?.backend === 'orca' && binding.sessionId === sessionId;
  })) throw new VerbRefusal('The native Orca chat is already bound to another role; reconcile exact chat ownership.');
}

function verifyRoleTimer(config: FactoryConfig, role: string, sessionId: string, cli: string,
  host: ReturnType<typeof inspectOrcaStartup>, workspace: string, entry: NonNullable<ReturnType<typeof portableSchedule>>) {
  const [id, schedule] = entry;
  const state = coreStore(config).read();
  if (!state) throw new VerbRefusal('Initialize the installation before verifying its role timer.');
  const previous = Object.values(state.schedules ?? {}).find(row => row.scheduleId === id && row.backend === 'orca');
  const bound = resolveBinding(config, role).session;
  const result = inspectPortableTimer({ config, installation: state.installation.id, cli, host },
    { id, schedule, workspace, session: sessionId, recordedTimer: previous?.schedulerId,
      discovery: bound?.backend !== 'orca' || bound.sessionId !== sessionId });
  if (!result.session || result.profileMismatch) throw new VerbRefusal(result.next);
}
