import { isDeepStrictEqual } from 'node:util';
import { orcaChatProfile } from './chat-profile.js';
import type { FactoryConfig } from '../../config/config.js';
import { orcaIntervalCron, type PortableDeclaration } from '../../config/schedule-config.js';
import { coreStore } from '../../config/state/core-store.js';
import type { ScheduleObservation } from '../../config/state/schema.js';
import { secondsPerMinute } from '../../model/time-units.js';
import { invocationConfigFlag } from '../../config/source.js';
import { effectiveScheduleRevision } from '../../schedules/schedule-revision.js';
import { quote } from '../../onboarding/process.js';
import { inspectOrcaStartup } from './startup-observation.js';
import { workspaceTimerPatch, type WorkspaceTimerTarget } from './startup-timer-guidance.js';

type Host = ReturnType<typeof inspectOrcaStartup>;
type Timer = NonNullable<ReturnType<Host['timer']>>;
type Run = NonNullable<ReturnType<Host['runs']>>[number];

export function portableSchedule(config: FactoryConfig, role: string) {
  return Object.entries(config.scheduling?.schedules ?? {}).find(
    (pair): pair is [string, PortableDeclaration] => pair[1].backend === 'ade' && pair[1].audience[0] === role);
}

export function orcaStartupWorkspace(host: Host, root: string) {
  const inventory = host.worktrees();
  if (!inventory || inventory.truncated) return;
  const matches = inventory.worktrees.filter(row => row.hostId === 'local' && row.path === root && !row.isArchived && !row.isBare);
  if (matches.length === 1) return matches[0].id;
}

type Context = { config: FactoryConfig; installation: string; cli: string; host: Host; launcher?: string; retry?: string };
type Target = { id: string; schedule: PortableDeclaration; workspace: string; session?: string; recordedTimer?: string };
type Result = { next?: string; launch?: true; session?: string; timer?: Timer; runs?: Run[]; ready?: true };

function timerGuidance(ctx: Context, target: Target): WorkspaceTimerTarget {
  const { installation, cli, config } = ctx;
  const { schedule, workspace } = target;
  const [role] = schedule.audience;
  const start = ctx.launcher ?? 'i247';
  const selector = invocationConfigFlag(config);
  const discovery = `You are the ${role} role. Read the startup briefing with ${start} briefing${selector} --role ${quote(role)} --section startup. Report this chat's session ID and wait for verified role binding.`;
  return { cli, role, name: `i247:${installation}:${role}`, profile: config.profiles[config.roles[role].profile], portable: true,
    retry: ctx.retry ?? `${start} startup${selector}`, discovery, plan: { mode: 'periodic', workspaceId: workspace,
      instruction: schedule.contents.prompt, interval: `${schedule.timing.intervalSeconds / secondsPerMinute}m`, timezone: 'UTC' } };
}

export function inspectPortableTimer(ctx: Context, target: Target): Result {
  const { host } = ctx;
  const inventory = host.inventory();
  if (!inventory) return { next: 'Verify the complete Orca automation inventory before proceeding.' };
  const guidance = timerGuidance(ctx, target);
  const matches = inventory.filter(row => row.name === guidance.name || row.id === target.recordedTimer);
  if (!matches.length && !target.recordedTimer && !target.session) return createPortableTimer(target, guidance);
  const [match] = matches;
  if (matches.length !== 1 || (target.recordedTimer && match.id !== target.recordedTimer)) {
    return { next: `${target.id}: reconcile the existing workspace automation identity before retrying startup.` };
  }
  const timer = host.timer(match.id);
  if (!matchesTarget(timer, match.id, target.workspace, guidance.profile.provider)) {
    return { next: `${target.id}: automation ${match.id} did not confirm the configured local workspace and provider ${guidance.profile.provider}.` };
  }
  return inspectSavedTimer(host, target, timer, guidance);
}

function createPortableTimer(target: Target, guidance: WorkspaceTimerTarget): Result {
  const { cli, name, profile, discovery, plan, retry } = guidance;
  const args = ['--name', name, '--workspace', `id:${target.workspace}`, '--provider', profile.provider,
    '--trigger', orcaIntervalCron(target.schedule.timing.intervalSeconds), '--timezone', plan.timezone, '--prompt', discovery];
  const command = `${quote(cli)} automations create --environment local --json --workspace-mode existing --disabled --reuse-session ${args.map(quote).join(' ')}`;
  return { launch: true, next: `With the schedule owner's authorization, create the disabled workspace timer with ${command}. Rerun ${retry} to read back its ID and Chat + Reuse settings before running it.` };
}

function matchesTarget(timer: Timer | undefined, id: string, workspace: string, provider: string): timer is Timer {
  return Boolean(timer && timer.id === id && timer.workspaceId === workspace && timer.workspaceMode === 'existing' && !timer.bot && timer.agentId === provider);
}

function inspectSavedTimer(host: Host, target: Target, timer: Timer, guidance: WorkspaceTimerTarget): Result {
  if (timer.surface !== 'chat' || !timer.reuseSession) return { timer, next: timer.enabled
    ? `Disable automation ${timer.id} before correcting Chat and Reuse session.`
    : workspaceTimerPatch(guidance, timer.id, host.help(['automations', 'edit'])) };
  if (timer.rrule !== orcaIntervalCron(target.schedule.timing.intervalSeconds) || timer.timezone !== guidance.plan.timezone) {
    return { timer, next: `${target.id}: reconcile the YAML cadence and UTC timezone on the same automation ${timer.id}; reobserve before running.` };
  }
  const runs = host.runs(timer.id);
  if (!runs || runs.some(row => row.automationId !== timer.id)) return { timer, next: `Verify the run history for ${timer.id} before proceeding.` };
  if (!runs.length && !target.session && !timer.enabled && timer.prompt === guidance.discovery) return { timer,
    next: `With the schedule owner's authorization, use Run now once on disabled automation ${timer.id} to establish its role chat. Rerun ${guidance.retry} after the completed run.` };
  return verifyTimerSession(host, target, timer, runs, guidance);
}

function verifyTimerSession(host: Host, target: Target, timer: Timer, runs: Run[], guidance: WorkspaceTimerTarget): Result {
  const latest = runs[0];
  const session = latest?.chatSessionId;
  if (latest?.status !== 'completed' || latest.sessionKind !== 'chat' || !session || (target.session && session !== target.session)) {
    return { timer, next: `Reconcile the existing run and reuse chat for ${timer.id} before retrying.` };
  }
  const chat = host.chat(session);
  if (chat?.orcaSessionId !== session || chat.places[0].worktreeId !== target.workspace || chat.places[0].agent !== timer.agentId) {
    return { timer, next: `Verify the native role chat for ${timer.id} before binding it.` };
  }
  const observed = orcaChatProfile(session, target.workspace);
  const evidence = { timer, session, runs };
  if (!isDeepStrictEqual(observed, guidance.profile)) return { ...evidence,
    next: `Profile mismatch in exact reuse chat ${session}. Expected ${JSON.stringify(guidance.profile)}. Observed ${JSON.stringify(observed ?? null)}. Set the model and effort in that chat, select Speed Fast for serviceTier priority when configured, and rerun ${guidance.retry} for readback. Keep the timer disabled until verified.` };
  return { ...evidence, ...workingTimer(target, evidence, guidance) };
}

function workingTimer(target: Target, evidence: { timer: Timer; session: string }, { cli, retry }: WorkspaceTimerTarget): Result {
  if (!target.session) return {};
  const { timer, session } = evidence;
  const prompt = target.schedule.contents.prompt;
  if (timer.prompt !== prompt) {
    const edit = `${quote(cli)} automations edit ${quote(timer.id)} --environment local --json --prompt ${quote(prompt)}`;
    return { next: `With the schedule owner's authorization, install the YAML prompt on the same disabled automation: ${edit}. Rerun ${retry} before enabling.` };
  }
  if (!timer.enabled) return { next: `With the schedule owner's authorization after role briefing, enable the verified timer with ${quote(cli)} automations edit ${quote(timer.id)} --environment local --json --enabled. Rerun ${retry} and observe a natural tick in ${session}.` };
  return { ready: true };
}

export function portableOrcaReceipt(config: FactoryConfig, id: string, schedule: PortableDeclaration, owner: string, session: string, cli: string): ScheduleObservation | undefined {
  const state = coreStore(config).read();
  if (!state || !schedule.enabled) return;
  const host = inspectOrcaStartup(cli);
  const workspace = orcaStartupWorkspace(host, config.root);
  if (!workspace) return;
  const previous = Object.values(state.schedules ?? {}).find(row => row.scheduleId === id && row.backend === 'orca');
  const result = inspectPortableTimer({ config, installation: state.installation.id, cli, host },
    { id, schedule, workspace, session, recordedTimer: previous?.schedulerId });
  if (!result.ready || !result.timer) return;
  const { timer } = result;
  return { installationId: state.installation.id, scheduleId: id, backend: 'orca', schedulerId: timer.id,
    observedAt: new Date().toISOString(), source: 'Verified Orca Workspace Automation Chat + Reuse', availability: 'observed',
    enabled: timer.enabled, nextRunAt: timer.nextRunAt == null ? null : new Date(timer.nextRunAt).toISOString(),
    ownerSession: owner, recipients: { [schedule.audience[0]]: session },
    acceptedRevision: effectiveScheduleRevision(config, schedule), timing: schedule.timing, contents: schedule.contents };
}
