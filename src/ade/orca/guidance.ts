import { coordinatorPolicy } from '../../config/coordinator-policy.js';
import type { Caller } from '../caller.js';
import type { Session } from '../../model/session.js';
import { orcaExecutable } from './executable.js';
import { quote } from '../../onboarding/process.js';

export const orcaGuidance = {
  session: '<actual-Orca-session-id>',
  coordination: {
    ...coordinatorPolicy,
    wakeup: ['Read configured native schedule owners with i247 schedule status. Reuse the observed schedule and its owner binding.'],
    handoff: 'Use verified Orca supervised worker placement for an assigned specialist. Give the worker its configured briefing command and durable task, assignment and revision references. Route routine outcomes to the coordinator and scope or external-rights exceptions to the configured supervisor.',
    recovery: 'After side effects settle, record canonical fact links, active owners, observed Orca session references, owned schedule state and next actions.',
  },
  profileCatalog: 'the verified native Orca profile catalog',
  observation: 'Verify native Orca chat and workspace readback before recording a session binding.',
  standingWorkspace: 'Choose the existing project workspace for the standing role’s Chat or Chat + Reuse timer. This is the role’s own Git checkout. Use the same workspace for its chat and automation. The coordinator selects task worktrees later.',
  placement() {
    const executable = orcaExecutable(process.env);
    if (!executable) return 'Verify the native Orca CLI supports supervised worker launch and separate task worktree placement. Report the limitation if it is unavailable.';
    return `For a code-changing assignment, launch the supervised Orca worker in a separate task worktree in the same project. Run ${quote(executable)} orchestration worker-start --task <orca-task-id> --agent <agent> --worktree new-child --base-branch <approved-base>. An exact selector id:<task-worktree-id> is valid for a checkout reserved for this assignment. Use the actual launch receipt and existing binding flow to confirm the worker’s own checkout, branch and SHA. If separate placement is unavailable, report the limitation.`;
  },
  contact(caller: Caller, role: string, recipient: Extract<Session, { backend: 'orca' }>) {
    if (recipient.surface === 'terminal') {
      return `Reconcile the active Orca dispatch for ${role} before contacting its registered terminal ${recipient.sessionId}.`;
    }
    if (caller.backend === 'orca' && caller.send) {
      const cli = quote(caller.send);
      const id = quote('orca_session_id:' + recipient.sessionId);
      return `Contact ${role} via \`${cli} agent send ${id} '<message>' --environment local\`. Verify the destination transcript with \`${cli} agent read ${id} --environment local --json\`.`;
    }
    return `Contact ${role} from Orca in its registered native chat ${recipient.sessionId}; verify the Orca messaging capability with Orca agent send --help before sending.`;
  },
  planningFallback: (selector: string) => ({ label: 'Optional Orca planning fallback', command: `i247 startup --ade orca${selector}` }),
  runtimeUnverified: 'Local Orca runtime is ready. Caller identity is unverified.',
  planningReady: 'The local Orca runtime is ready for explicit read-only planning.',
  placementReadback: (parentRole: string, task: string) => ({
    next: `${parentRole}: reconcile the existing Orca task and dispatch readback for #${task}, then explicitly bind the verified worker.`,
    nextCommand: null,
  }),
  recordedLink: (link: string) => link.startsWith('orca-session://'),
  portableScheduleSteps: ['Use startup to verify the Orca Workspace Automation with Chat + Reuse and bind the standing role chat.'],
  scheduleSteps: ['Apply the native Orca timer against the verified bot chat binding.'],
};
