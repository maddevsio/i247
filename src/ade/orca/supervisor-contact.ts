import type { Session } from '../../model/session.js';
import type { Caller } from '../caller.js';
import type { FactoryConfig } from '../../config/config.js';
import { resolveBinding } from '../../config/state/bindings.js';
import { observeOrcaChatProfile } from './chat-profile.js';
import { orcaExecutable } from './executable.js';
import { orcaStartupWorkspace } from './portable-schedule.js';
import { inspectOrcaStartup } from './startup-observation.js';
import { orcaGuidance } from './guidance.js';

export function orcaSupervisorContact(config: FactoryConfig, caller: Caller, selector: string) {
  const role = Object.keys(config.roles).find(id => config.roles[id].permissions.includes('supervision.read'));
  if (!role) return 'Configure a supervising role with supervision.read before routing coordinator messages.';
  const { session, mismatch, registered } = resolveBinding(config, role);
  const inspect = `i247 state status ${selector.trim()}`.trimEnd();
  const status = `Inspect ${inspect} and reconcile the registered binding for ${role}.`;
  if (mismatch || registered?.status === 'stale') return status;
  const t3 = session ? session.backend === 't3' && session.sessionId : resolveBinding(config, 'supervision').threadId;
  if (t3) return `Contact ${role} from T3 in its registered T3 session ${t3}. ${status}`;
  if (session?.backend !== 'orca') return `No registered supervisor chat for ${role}. ${status}`;
  if (session.sessionId === caller.sessionId) return `The caller and supervisor resolve to the same Orca session. ${status}`;
  const peer = Object.entries(config.topology.actors).find(([id, actor]) =>
    id !== role && actor.placement === 'standalone' && sharesChat(id, session.sessionId));
  if (peer) return `Roles ${role} and ${peer[0]} resolve to the same Orca chat. Reconcile the registered ownership before sending. ${status}`;
  if (!verified(role, session)) {
    return `The registered Orca supervisor chat for ${role} is unverified. Inspect it with Orca agent show. ${status}`;
  }
  if (caller.backend !== 'orca') return `Verified Orca supervisor chat ${session.sessionId} for ${role}. Rerun from the live Orca coordinator chat to verify native send capability.`;
  return orcaGuidance.contact(caller, role, session);

  function sharesChat(role: string, id: string) {
    const { session } = resolveBinding(config, role);
    return session?.backend === 'orca' && session.sessionId === id;
  }

  function verified(role: string, session: Extract<Session, { backend: 'orca' }>) {
    const cli = orcaExecutable(process.env);
    if (!cli || session.surface !== 'chat' || session.launchRef) return false;
    const host = inspectOrcaStartup(cli);
    const workspace = orcaStartupWorkspace(host, config.root, session.sessionId);
    const profile = config.profiles[config.roles[role].profile];
    return Boolean(workspace.id && observeOrcaChatProfile(host, session.sessionId, workspace.id, profile)?.matches);
  }
}
