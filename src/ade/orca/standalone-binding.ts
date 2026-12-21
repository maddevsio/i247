import type { FactoryConfig } from '../../config/config.js';
import type { Session } from '../../model/session.js';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { matchesOrcaProfile, orcaChatProfile } from './chat-profile.js';
import { orcaExecutable } from './executable.js';
import { verifyOrcaChat } from './placement.js';
import { orcaStartupWorkspace, portableSchedule } from './portable-schedule.js';
import { inspectOrcaStartup } from './startup-observation.js';

export function verifyOrcaStandaloneBinding(config: FactoryConfig, role: string, session: Extract<Session, { backend: 'orca' }>) {
  const configured = Object.hasOwn(config.roles, role) && config.profiles[config.roles[role].profile];
  if (!configured) throw new VerbRefusal(`Orca standalone binding requires a configured role: ${role}`);
  if (configured.provider === 'codex') return verifyOrcaChat(session);
  if (session.surface !== 'chat' || session.launchRef) {
    throw new VerbRefusal('Standalone Orca roles require a native chat with no delegated launch reference');
  }
  if (portableSchedule(config, role)?.[1].enabled) {
    throw new VerbRefusal(`Orca Workspace Automation Chat + Reuse requires Codex; ${role} uses ${configured.provider}`);
  }
  const { host, chat } = inspectStandaloneChat(session.sessionId);
  const { agent } = chat.places[0];
  if (agent !== configured.provider) {
    throw new VerbRefusal(`Orca chat provider mismatch: observed ${agent}, configured ${configured.provider}`);
  }
  if (agent !== 'claude') {
    throw new VerbRefusal(`Orca standalone binding does not support provider ${agent}`);
  }
  const workspace = orcaStartupWorkspace({ ...host, chat: () => chat }, config.root, session.sessionId);
  if (!workspace.id) throw new VerbRefusal(workspace.next);
  verifyChatProfile(session.sessionId, workspace.id, configured);
}

function verifyChatProfile(sessionId: string, workspaceId: string, configured: FactoryConfig['profiles'][string]) {
  const profile = orcaChatProfile(sessionId, workspaceId);
  if (!matchesOrcaProfile(profile, configured)) {
    throw new VerbRefusal(`Orca chat profile mismatch: observed ${profile?.provider ?? 'unknown'}/${profile?.model ?? 'unknown'}, configured ${configured.provider}/${configured.model}. Verify the model and profile options before binding.`);
  }
}

function inspectStandaloneChat(sessionId: string) {
  const cli = orcaExecutable(process.env);
  const host = cli && inspectOrcaStartup(cli);
  const chat = host && host.chat(sessionId);
  if (!host || !chat || chat.orcaSessionId !== sessionId) {
    throw new VerbRefusal(`Verify the exact local Orca chat ${sessionId} with agent show before binding`);
  }
  return { host, chat };
}
