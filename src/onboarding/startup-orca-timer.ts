import type { FactoryConfig } from '../config/config.js';
import type { inspectOrcaStartup } from '../ade/orca/startup-observation.js';
import type { OrcaRolePlan } from './startup-orca-input.js';
import { startupCron } from './startup-orca-input.js';
import { quote } from './process.js';
import { hasReceipt } from './startup-prompts.js';

type Host = ReturnType<typeof inspectOrcaStartup>;
type Profile = FactoryConfig['profiles'][string];
type Periodic = Extract<OrcaRolePlan, { mode: 'periodic' }>;
type Run = NonNullable<ReturnType<Host['runs']>>[number];
const requiredRuns = 2;
type Timer = NonNullable<ReturnType<Host['timer']>>;

export function inspectWorkspaceTimer(host: Host, cli: string, plan: Periodic, name: string, profile: Profile, discovery: string, reserved: string[]) {
  const inventory = host.inventory();
  const inspect = `${cli} automations list --environment local --json`;
  if (!inventory) return { next: `Automation inventory unavailable. Inspect ${inspect} and the Orca UI before creating anything.` };
  const candidates = inventory.filter(row => !reserved.includes(row.name)
    && (row.name === name || row.workspaceId === plan.workspaceId || row.id === plan.automationId));
  if (!plan.automationId && candidates.length === 0) return { next: createGuidance(host, cli, plan, name, profile, discovery) };
  const existing = plan.automationId ? candidates.find(row => row.id === plan.automationId) : candidates.find(row => row.name === name);
  if ((!plan.automationId && candidates.length > 1) || !existing || candidates.some(row => row.id !== existing.id && row.name === name)) {
    return { next: `Inspect existing automation and run records (${candidates.map(row => row.id).join(', ') || 'recorded ID missing'}). Set its verified automationId in the plan after reconciling identity and any duplicate owner.` };
  }
  const timer = host.timer(existing.id);
  if (timer?.id !== existing.id) return { next: `Read back the saved automation ID ${existing.id} before retrying any action.` };
  const next = timerCorrection(timer, plan, profile.provider);
  if (next) return { next };
  const runs = host.runs(timer.id);
  if (!runs || runs.some(run => run.automationId !== timer.id)) return { next: `Inspect run records for ${timer.id}; reconcile the exact ID before retrying a run.` };
  return { timer, runs };
}

function timerCorrection(timer: Timer, plan: Periodic, provider: string) {
  if (timer.workspaceMode !== 'existing' || timer.workspaceId !== plan.workspaceId || timer.agentId !== provider) {
    return `Automation ${timer.id} has a different workspace or provider. Reconcile that record before running it.`;
  }
  if (timer.surface !== 'chat' || timer.reuseSession !== true) {
    return `In Orca Workspace Automations, edit ${timer.id} and set Open in → Chat and Reuse session. Save and read back surface=chat and reuseSession=true before any verification run.`;
  }
  if (timer.rrule !== startupCron(plan.interval) || timer.timezone !== plan.timezone) {
    return `Reconcile the cadence and timezone of ${timer.id} with the plan before running it.`;
  }
}

function createGuidance(host: Host, cli: string, plan: Periodic, name: string, profile: Profile, discovery: string) {
  if (plan.sessionId) return 'An existing ordinary chat cannot be selected by Workspace Automation. Reconcile its existing automation or ask the operator to choose the intended startup route.';
  const help = host.help(['automations', 'create']);
  const trigger = startupCron(plan.interval);
  const ui = `In Orca Workspace Automations, create a disabled automation named ${name} for existing workspace ${plan.workspaceId} with the configured profile, cadence ${plan.interval} (${trigger}) in ${plan.timezone}, Open in → Chat and Reuse session. Use the discovery prompt.`;
  const args = ['--model', profile.model, ...(profile.effort ? ['--effort', profile.effort] : []), '--workspace', `id:${plan.workspaceId}`, '--name', name, '--trigger', trigger, '--timezone', plan.timezone,
    '--provider', profile.provider, '--prompt', discovery];
  const command = `${cli} automations create --environment local --json --disabled --workspace-mode existing --surface chat --reuse-session ${args.map(quote).join(' ')}`;
  const flags = ['--surface', '--reuse-session', '--disabled', '--workspace-mode', '--model', ...(profile.effort ? ['--effort'] : [])];
  const action = !profile.options && flags.every(flag => help?.includes(flag))
    ? `Use ${command}. If an option is rejected, use the UI after checking the saved record. ${ui}`
    : `The supported CLI has no verified Chat + Reuse create route. ${ui}`;
  return `${action} Save and read back the exact ID, workspace, profile, cadence, surface=chat and reuseSession=true before Run now. If the result is lost or an option is refused, inspect automation list/show and run history before retrying. The first run creates its own chat.`;
}

export function timerSession(plan: Periodic, timer: Timer, runs: Run[], discovery: string) {
  const last = runs[0];
  const terminalOnly = runs.every(run => ['completed', 'dispatch_failed'].includes(run.status) && run.sessionKind === 'terminal' && run.chatSessionId === null);
  if (!plan.sessionId && terminalOnly) return { prompt: discovery, next: timer.prompt === discovery && !timer.enabled
    ? `Use Run now once on disabled automation ${timer.id} to discover its own chat. Then inspect its run and live agent record.`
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
