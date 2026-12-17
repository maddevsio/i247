import { isDeepStrictEqual } from 'node:util';
import { workspaceTimerCreate, workspaceTimerPatch, workspaceTimerProfile, type WorkspaceTimerTarget } from '../ade/orca/startup-timer-guidance.js';
import { quote } from './process.js';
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
  const inspect = `${quote(cli)} automations list --environment local --json`;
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
  if (!timer) return { next: `Read back the saved automation ID ${id} before retrying any action.` };
  const expected = { id, workspaceMode: 'existing', workspaceId: plan.workspaceId, provider: profile.provider };
  const observed = { id: timer.id, workspaceMode: timer.workspaceMode, workspaceId: timer.workspaceId, provider: timer.agentId };
  if (!isDeepStrictEqual(expected, observed)) {
    return { next: `Reconcile the saved automation target for ${target.role}. Expected ${JSON.stringify(expected)}. Observed ${JSON.stringify(observed)}. Confirm the intended automation and workspace in the plan, then rerun startup.` };
  }
  if (timer.bot) return { next: `Reconcile automation ${id} with the expected workspace target before proceeding.` };
  const correction = savedTimerCorrection(host, target, timer);
  if (correction) return { automationId: timer.id, next: correction };
  const runs = host.runs(timer.id);
  if (!runs || runs.some(run => run.automationId !== timer.id)) return { automationId: timer.id, next: `Inspect run records for ${timer.id}; reconcile the exact ID before retrying a run.` };
  return { timer, runs };
}

function savedTimerCorrection(host: Host, target: WorkspaceTimerTarget, timer: Timer) {
  const { plan, profile } = target;
  if (timer.surface !== 'chat' || timer.reuseSession !== true) {
    return timer.enabled
      ? `Disable verified workspace automation ${timer.id} and rerun startup before reconciling Chat and Reuse session.`
      : workspaceTimerPatch(target, timer.id, host.help(['automations', 'create']));
  }
  if (timer.rrule !== startupCron(plan.interval) || timer.timezone !== plan.timezone) {
    return `Reconcile the cadence and timezone of ${timer.id} with the plan before running it.`;
  }
  if (plan.automationId !== timer.id || !isDeepStrictEqual(plan.observedProfile, profile)) {
    return workspaceTimerProfile(target);
  }
}

export function timerSession(plan: Periodic, timer: Timer, runs: Run[], discovery: string) {
  const last = runs[0];
  const terminalOnly = runs.every(run => ['completed', 'dispatch_failed'].includes(run.status) && run.sessionKind === 'terminal' && run.chatSessionId === null);
  if (!plan.sessionId && terminalOnly) return { prompt: discovery, next: timer.prompt === discovery && !timer.enabled
    ? `Use Run now once on disabled automation ${timer.id} so that automation creates the role chat. Inspect its run and live agent record, then rerun startup to bind the resulting session.`
    : `Keep ${timer.id} disabled and install the discovery prompt before the first verification run.` };
  if (!last) return { next: `Inspect the run history for automation ${timer.id} and reconcile its recorded chat before any retry.` };
  if (last.status !== 'completed' || last.sessionKind !== 'chat' || last.workspaceId !== plan.workspaceId || !last.chatSessionId) {
    return { next: `Run ${last.id} does not confirm a completed chat in the selected workspace. Inspect the existing run and chat before any retry.` };
  }
  return { sessionId: last.chatSessionId };
}

export function tickDelivery(timer: Timer, runs: Run[], sessionId: string, prompt: string, receipt: string) {
  if (timer.prompt !== prompt) return { next: `Replace the saved prompt of ${timer.id} with the generated recurring prompt and verify its readback on the same automation ID with Reuse session still set.`, runs: [] };
  const matches = runs.filter(run => run.status === 'completed' && run.sessionKind === 'chat' && run.chatSessionId === sessionId
    && run.workspaceId === timer.workspaceId && ['manual', 'scheduled'].includes(run.trigger)
    && hasReceipt(run.outputSnapshot?.content ?? '', receipt));
  const observed = [...new Map(matches.map(run => [run.id, run])).values()]
    .map(run => ({ id: run.id, origin: run.trigger, sessionId, turn: 'completed' }));
  if (!timer.enabled) return { next: `Enable the verified automation ${timer.id} with the working prompt and Reuse session still set. Observe a natural run.`, runs: observed };
  if (observed.length < requiredRuns || !observed.some(run => run.origin === 'scheduled')) {
    return { next: `Observe two completed runs of ${timer.id} with the working prompt in ${sessionId}, including a natural run. Manual runs establish session and prompt evidence only.`, runs: observed };
  }
  return { runs: observed };
}
