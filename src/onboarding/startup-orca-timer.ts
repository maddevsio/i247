import { isDeepStrictEqual } from 'node:util';
import { workspaceTimerCreate, workspaceTimerHandoff, type WorkspaceTimerTarget } from '../ade/orca/startup-timer-guidance.js';
import type { inspectOrcaStartup } from '../ade/orca/startup-observation.js';
import type { OrcaRolePlan } from './startup-orca-input.js';
import { startupCron } from './startup-orca-input.js';
import { hasReceipt } from './startup-prompts.js';

type Host = ReturnType<typeof inspectOrcaStartup>;
type Periodic = Extract<OrcaRolePlan, { mode: 'periodic' }>;
type Run = NonNullable<ReturnType<Host['runs']>>[number];
const requiredRuns = 2;
type Timer = NonNullable<ReturnType<Host['timer']>>;
type TimerInspection = { next: string; launch?: true; automationId?: string; timer?: never }
  | { next?: never; timer: Timer; runs: Run[] };

export function inspectWorkspaceTimer(host: Host, target: WorkspaceTimerTarget, reserved: string[]): TimerInspection {
  const { cli, plan, name } = target;
  const inventory = host.inventory();
  const inspect = `${cli} automations list --environment local --json`;
  if (!inventory) return { next: `Automation inventory unavailable. Inspect ${inspect} and the Orca UI before creating anything.` };
  const candidates = inventory.filter(row => !reserved.includes(row.name)
    && (row.name === name || row.workspaceId === plan.workspaceId || row.id === plan.automationId));
  if (!plan.automationId && candidates.length === 0) {
    if (plan.sessionId) return { next: 'An existing ordinary chat cannot be selected by Workspace Automation. Reconcile its existing automation or ask the operator to choose the intended startup route.' };
    return { launch: true, next: workspaceTimerCreate(target, host.help(['automations', 'create'])) };
  }
  const existing = plan.automationId ? candidates.find(row => row.id === plan.automationId) : candidates.find(row => row.name === name);
  if ((!plan.automationId && candidates.length > 1) || !existing || candidates.some(row => row.id !== existing.id && row.name === name)) {
    return { next: `Inspect existing automation and run records (${candidates.map(row => row.id).join(', ') || 'recorded ID missing'}). Set its verified automationId in the plan after reconciling identity and any duplicate owner.` };
  }
  return inspectSavedTimer(host, target, existing.id);
}

function inspectSavedTimer(host: Host, target: WorkspaceTimerTarget, id: string) {
  const { plan, profile } = target;
  const timer = host.timer(id);
  if (timer?.id !== id) return { next: `Read back the saved automation ID ${id} before retrying any action.` };
  const mismatch = timerCorrection(timer, plan, profile.provider);
  if (mismatch || !isDeepStrictEqual(plan.observedProfile, profile)) {
    return { automationId: timer.id, next: [workspaceTimerHandoff(target, timer.id), mismatch].filter(Boolean).join('\n') };
  }
  const runs = host.runs(timer.id);
  if (!runs || runs.some(run => run.automationId !== timer.id)) return { automationId: timer.id, next: `Inspect run records for ${timer.id}; reconcile the exact ID before retrying a run.` };
  return { timer, runs };
}

function timerCorrection(timer: Timer, plan: Periodic, provider: string) {
  if (timer.workspaceMode !== 'existing' || timer.workspaceId !== plan.workspaceId || timer.agentId !== provider) {
    return `Automation ${timer.id} has a different workspace or provider. Reconcile that record before running it.`;
  }
  if (timer.surface !== 'chat' || timer.reuseSession !== true) {
    return `Saved automation ${timer.id} needs surface=chat and reuseSession=true before any verification run.`;
  }
  if (timer.rrule !== startupCron(plan.interval) || timer.timezone !== plan.timezone) {
    return `Reconcile the cadence and timezone of ${timer.id} with the plan before running it.`;
  }
}

export function timerSession(plan: Periodic, timer: Timer, runs: Run[], discovery: string) {
  const last = runs[0];
  const terminalOnly = runs.every(run => ['completed', 'dispatch_failed'].includes(run.status) && run.sessionKind === 'terminal' && run.chatSessionId === null);
  if (!plan.sessionId && terminalOnly) return { prompt: discovery, next: timer.prompt === discovery && !timer.enabled
    ? `Use Run now once on disabled automation ${timer.id} so the automation can create its own chat. Then inspect its run and live agent record.`
    : `Keep ${timer.id} disabled and install the discovery prompt before the first verification run.` };
  if (!last) return { next: `Inspect the run history for automation ${timer.id} and reconcile its recorded chat before any retry.` };
  if (last.status !== 'completed' || last.sessionKind !== 'chat' || last.workspaceId !== plan.workspaceId || !last.chatSessionId) {
    return { next: `Run ${last.id} does not confirm a completed chat in the selected workspace. Inspect the existing run and chat before any retry.` };
  }
  return { sessionId: last.chatSessionId };
}

export function tickDelivery(timer: Timer, runs: Run[], sessionId: string, prompt: string, receipt: string) {
  if (timer.prompt !== prompt) return { next: `Replace the saved prompt of ${timer.id} with the generated recurring prompt and verify its readback.`, runs: [] };
  const matches = runs.filter(run => run.status === 'completed' && run.sessionKind === 'chat' && run.chatSessionId === sessionId
    && run.workspaceId === timer.workspaceId && ['manual', 'scheduled'].includes(run.trigger)
    && hasReceipt(run.outputSnapshot?.content ?? '', receipt));
  const observed = [...new Map(matches.map(run => [run.id, run])).values()]
    .map(run => ({ id: run.id, origin: run.trigger, sessionId, turn: 'completed' }));
  if (!timer.enabled) return { next: `Enable the verified automation ${timer.id} and observe a natural run.`, runs: observed };
  if (observed.length < requiredRuns || !observed.some(run => run.origin === 'scheduled')) {
    return { next: `Observe two completed runs of ${timer.id} with the working prompt in ${sessionId}, including a natural run. Manual runs establish session and prompt evidence only.`, runs: observed };
  }
  return { runs: observed };
}
