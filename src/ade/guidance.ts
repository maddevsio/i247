import type { Caller } from './caller.js';

export function contactHint(caller: Caller, role: string, threadId?: string | null): string {
  if (threadId) {
    if (caller.backend === 't3') return `Contact ${role} via t3_thread_send for ${threadId}.`;
    if (caller.backend === 'orca') return `Contact ${role} in its registered T3 session.`;
  }
  if (caller.backend === 'orca' && !threadId) {
    return `Confirm the recipient for ${role}${caller.send ? '; the Orca command form is orca-ide agent send <session> <message> --environment local' : ' and verify the available Orca messaging capability'}.`;
  }
  return `Contact the assigned ${role} using its registered session.`;
}
