import type { Caller } from './caller.js';
import type { Session } from '../model/session.js';
import { quote } from '../onboarding/process.js';

export function contactHint(caller: Caller, role: string, recipient?: Session): string {
  if (!recipient) return `Confirm the registered recipient for ${role} before sending.`;
  if (!caller.backend) return `Contact the assigned ${role} using its registered session.`;
  if (recipient.backend === 't3') {
    if (caller.backend === 't3') return `Contact ${role} via t3_thread_send for ${recipient.sessionId}.`;
    return `Contact ${role} from T3 in its registered T3 session ${recipient.sessionId}.`;
  }
  if (recipient.surface === 'terminal') {
    return `Reconcile the active Orca dispatch for ${role} before contacting its registered terminal ${recipient.sessionId}.`;
  }
  if (caller.backend === 'orca' && caller.send) {
    return `Contact ${role} via \`${quote(caller.send)} agent send ${quote(recipient.sessionId)} '<message>' --environment local\`.`;
  }
  return `Contact ${role} from Orca in its registered native chat ${recipient.sessionId}; verify the Orca messaging capability before sending.`;
}
