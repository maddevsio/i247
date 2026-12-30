import { authorize } from '../../config/authorization.js';
import { selectedConfigSource } from '../../config/source.js';
import { resolveBinding } from '../../config/state/bindings.js';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { matchesOrcaTiming, orcaScheduleTiming, orcaTimingArgs, unverifiedOrcaRule } from './schedule-timing.js';
import { schedulePrecheck } from './schedule-precheck.js';
import { orcaScheduleExecutable } from './schedule-host.js';
import { observeOrcaChatProfile } from './chat-profile.js';
import type { FactoryConfig } from '../../config/config.js';
import { orcaIntervalRestriction, transferSchedule, type PortableDeclaration } from '../../config/schedule-config.js';
import { coreStore } from '../../config/state/core-store.js';
import type { CoreState, ScheduleObservation } from '../../config/state/schema.js';
import { invocationConfigFlag } from '../../config/source.js';
import { effectiveScheduleRevision } from '../../schedules/schedule-revision.js';
import { probe, quote } from '../../onboarding/process.js';
import { inspectOrcaStartup } from './startup-observation.js';
import { profileRepair } from './startup-profile-repair.js';
import { workspaceTimerPatch } from './startup-timer-guidance.js';

type Host = ReturnType<typeof inspectOrcaStartup>;
type Timer = NonNullable<ReturnType<Host['timer']>>;
type Run = NonNullable<ReturnType<Host['runs']>>[number];

export function portableSchedule(config: FactoryConfig, role: string) {
  return Object.entries(config.scheduling?.schedules ?? {}).find(
    (pair): pair is [string, PortableDeclaration] => pair[1].backend === 'ade' && pair[1].audience[0] === role);
}

/** Existing role chats retain their workspace. Only a new chat starts at the configured root. */
export function orcaStartupWorkspace(host: Host, root: string, session?: string) {
  const inventory = host.worktrees();
  if (!inventory || inventory.truncated) return { next: 'Verify complete local Orca worktree readback with worktree list --environment local --json.' };
  const local = inventory.worktrees.filter(row => row.hostId === 'local' && !row.isArchived && !row.isBare);
  if (!session) {
    const matches = local.filter(row => row.path === root);
    if (matches.length === 1) return { id: matches[0].id };
    if (matches.length > 1) return { next: `Multiple local Orca workspaces match ${root}. Reconcile the duplicate entries with worktree list --environment local --json.` };
    return { next: `Open the exact project root ${root} as one local Orca workspace.` };
  }
  const chat = host.chat(session);
  if (chat?.orcaSessionId !== session) return { next: `Inspect agent show ${quote(session)} --environment local --json and verify the exact local chat and workspace ID.` };
  const id = chat.places[0].worktreeId;
  const matches = local.filter(row => row.id === id);
  if (matches.length === 1 && sameProject(root, matches[0].path)) return { id };
  return { next: `Verify the exact workspace ${id} for bound Orca chat ${session} and its Git project with worktree list --environment local --json.` };
}

function sameProject(root: string, workspace: string) {
  if (root === workspace) return true;
  const args = ['rev-parse', '--path-format=absolute', '--git-common-dir'];
  const project = probe('git', args, root);
  return Boolean(project && probe('git', args, workspace) === project);
}

type Context = { config: FactoryConfig; installation: string; cli: string; host: Host; launcher?: string; retry?: string };
type Target = { id: string; schedule: PortableDeclaration; workspace: string; session?: string; recordedTimer?: string; discovery?: boolean };
type TimerNext = { next?: string; ready?: true };
type SessionEvidence = { timer: Timer; session: string; runs: Run[]; launch?: never };
type Result = { next: string; launch?: true; timer?: Timer; session?: never; runs?: never; ready?: never }
  | (SessionEvidence & TimerNext & { profileMismatch?: never })
  | (SessionEvidence & { profileMismatch: true; next: string; ready?: never });

function timerGuidance(ctx: Context, target: Target) {
  const { installation, cli, config } = ctx;
  const { schedule, workspace } = target;
  const [role] = schedule.audience;
  const start = ctx.launcher ?? (process.env.I247_INVOKED_LAUNCHER ? quote(process.env.I247_INVOKED_LAUNCHER) : 'i247');
  const selector = invocationConfigFlag(config);
  const discovery = `You are the ${role} role. Read the startup briefing with ${start} briefing${selector} --role ${quote(role)} --section startup. Report this chat's session ID and wait for verified role binding.`;
  return { cli, role, name: `i247:${installation}:${role}`, profile: config.profiles[config.roles[role].profile],
    retry: ctx.retry ?? `${start} startup${selector}`, discovery, workspaceId: workspace };
}

export function inspectPortableTimer(ctx: Context, target: Target): Result {
  const timing = orcaScheduleTiming(target.schedule.timing);
  if (!timing) return { next: `${target.id}: ${orcaIntervalRestriction}` };
  const { host } = ctx;
  const inventory = host.inventory();
  if (!inventory) return { next: 'Verify the complete Orca automation inventory before proceeding.' };
  const guidance = timerGuidance(ctx, target);
  const matches = inventory.filter(row => row.name === guidance.name || row.id === target.recordedTimer);
  if (!matches.length && !target.recordedTimer && !target.session) return createPortableTimer(host, target, guidance, timing);
  const [match] = matches;
  if (matches.length !== 1 || (target.recordedTimer && match.id !== target.recordedTimer)) {
    return { next: `${target.id}: reconcile the existing workspace automation identity before retrying startup.` };
  }
  const timer = host.timer(match.id);
  if (!matchesTarget(timer, match.id, target.workspace, guidance.profile.provider)) {
    return { next: `${target.id}: automation ${match.id} did not confirm the configured local workspace and provider ${guidance.profile.provider}.` };
  }
  return inspectSavedTimer(ctx, target, timer, guidance, timing);
}

function createPortableTimer(host: Host, target: Target, guidance: ReturnType<typeof timerGuidance>, timing: NonNullable<ReturnType<typeof orcaScheduleTiming>>): Result {
  const { cli, name, profile, discovery, retry } = guidance;
  const args = ['--name', name, '--workspace', `id:${target.workspace}`, '--provider', profile.provider,
    ...orcaTimingArgs(timing), '--prompt', discovery];
  const help = host.help(['automations', 'create']);
  const flags = ['--workspace-mode', '--workspace', '--disabled', '--provider', '--reuse-session', '--trigger', '--timezone', '--prompt', '--name'];
  if (!help || !flags.every(flag => help.split('\n').some(line => line.trimStart().startsWith(flag + ' ')))) {
    return { launch: true, next: `The Orca CLI did not confirm disabled Workspace Automation creation with reuse. With owner authorization, use the Orca UI if it offers this operation: create one disabled, non-bot automation named ${name} for provider ${profile.provider} in existing workspace ${target.workspace}. Set Chat, Reuse session, and the configured cadence (${orcaTimingArgs(timing).slice(1).join(' ')}). Set this discovery prompt:\n${discovery}\nRerun ${retry} before any run. An eligible ordinary native chat is available for untimed work if Chat + Reuse is refused.` };
  }
  const command = `${quote(cli)} automations create --environment local --json --workspace-mode existing --disabled --reuse-session ${args.map(quote).join(' ')}`;
  return { launch: true, next: `With the schedule owner's authorization, create the disabled workspace timer with ${command}. Rerun ${retry} to read back its ID and Chat + Reuse settings before running it.` };
}

function matchesTarget(timer: Timer | undefined, id: string, workspace: string, provider: string): timer is Timer {
  return Boolean(timer && timer.id === id && timer.workspaceId === workspace && timer.workspaceMode === 'existing' && !timer.bot && timer.agentId === provider);
}

function inspectSavedTimer(ctx: Context, target: Target, timer: Timer, guidance: ReturnType<typeof timerGuidance>, timing: NonNullable<ReturnType<typeof orcaScheduleTiming>>): Result {
  const { host } = ctx;
  if (timer.surface !== 'chat' || !timer.reuseSession) return { timer, next: timer.enabled
    ? `Disable automation ${timer.id} before correcting Chat and Reuse session.`
    : workspaceTimerPatch(guidance, timer.id, host.help(['automations', 'edit'])) };
  if (!matchesOrcaTiming(timer, timing)) {
    if (target.schedule.timing.kind !== 'interval') {
      const args = orcaTimingArgs(timing).map(quote).join(' ');
      return { timer, next: `With the schedule owner's authorization, validate and reconcile the rule on the same automation with ${quote(ctx.cli)} automations edit ${quote(timer.id)} --environment local --json ${args}. Rerun ${guidance.retry} to verify readback.` };
    }
    return { timer, next: `${target.id}: reconcile the YAML cadence and UTC timezone on the same automation ${timer.id}; reobserve before running.` };
  }
  if (target.schedule.timing.kind !== 'interval') {
    const unverified = unverifiedOrcaRule(timer.rrule);
    if (unverified) return { timer, next: `${target.id}: Orca readback cannot verify the requested recurrence part ${JSON.stringify(unverified)}. Preserve the timer and reconcile the rule.` };
  }
  const runs = host.runs(timer.id);
  if (!runs || runs.some(row => row.automationId !== timer.id)) return { timer, next: `Verify the run history for ${timer.id} before proceeding.` };
  if (!runs.length && !target.session && !timer.enabled && timer.prompt === guidance.discovery) return { timer,
    next: `With the schedule owner's authorization, use Run now once on disabled automation ${timer.id} to establish its role chat. Rerun ${guidance.retry} after the completed run.` };
  return verifyTimerSession(ctx, target, timer, runs, guidance);
}

function verifyTimerSession(ctx: Context, target: Target, timer: Timer, runs: Run[], guidance: ReturnType<typeof timerGuidance>): Result {
  const latest = runs[0];
  if (!completedReuseRun(latest, latest?.chatSessionId) || (target.session && latest.chatSessionId !== target.session)) {
    return { timer, next: `Reconcile the existing run and reuse chat for ${timer.id} before retrying.` };
  }
  const session = latest.chatSessionId;
  if (!verifyDiscovery(ctx.host, target, timer, latest, guidance.discovery, session)) {
    return { timer, next: `Verify the completed manual discovery on disabled automation ${timer.id} in its configured workspace before binding.` };
  }
  const observed = observeOrcaChatProfile(ctx.host, session, target.workspace, guidance.profile);
  if (!observed) return { timer, next: `Verify the native role chat for ${timer.id} before binding it.` };
  const evidence = { timer, session, runs };
  if (!observed.matches) return { ...evidence, profileMismatch: true as const,
    next: profileMismatch(timer, session, observed.profile, guidance) };
  if (!target.session || target.discovery) return evidence;
  return { ...evidence, ...workingTimer(ctx, target, evidence, guidance) };
}

function completedReuseRun(run: Run | undefined, session: string | null | undefined): run is Run & { chatSessionId: string } {
  return run?.status === 'completed' && run.sessionKind === 'chat' && !!session && run.chatSessionId === session;
}

function verifyDiscovery(host: Host, target: Target, timer: Timer, run: Run, prompt: string, session: string) {
  if (run.workspaceId !== target.workspace) return false;
  if (target.session && !target.discovery) return true;
  if (timer.enabled || run.trigger !== 'manual' || timer.prompt !== prompt) return false;
  const transcript = host.transcript(session);
  return transcript?.orcaSessionId === session && transcript.entries.some(entry => entry.role === 'user' && entry.text?.trim() === prompt);
}

function profileMismatch(timer: Timer, session: string, observed: NonNullable<ReturnType<typeof observeOrcaChatProfile>>['profile'], guidance: ReturnType<typeof timerGuidance>) {
  if (timer.enabled) return `Disable automation ${timer.id} before repairing its exact reuse chat profile. Rerun ${guidance.retry}.`;
  return profileRepair({ ...guidance, session, observed, workspace: guidance.workspaceId, timer: timer.id });
}

function workingTimer(ctx: Context, target: Target, evidence: { timer: Timer; session: string }, { cli, retry }: ReturnType<typeof timerGuidance>): TimerNext {
  const precheck = schedulePrecheck(ctx.config, target.id, ctx.cli);
  const { timer, session } = evidence;
  const prompt = target.schedule.contents.prompt;
  if (timer.prompt !== prompt || timer.precheck?.command !== precheck) {
    const edit = `${quote(cli)} automations edit ${quote(timer.id)} --environment local --json --prompt ${quote(prompt)} --precheck ${quote(precheck)}`;
    if (timer.enabled) return { next: `Disable verified automation ${timer.id} before correcting its prompt or admission command. Rerun ${retry}.` };
    return { next: `With the schedule owner's authorization, install the YAML prompt and STOP precheck on the same disabled automation: ${edit}. Rerun ${retry} before enabling.` };
  }
  if (!timer.enabled && target.recordedTimer === timer.id && !portableAdmissionOpen(ctx.config)) {
    return { ready: true, next: `Keep automation ${timer.id} disabled while STOP or installation recovery is active.` };
  }
  if (!timer.enabled && target.recordedTimer === timer.id) return { ready: true,
    next: `With the schedule owner's authorization after role briefing, enable the verified timer with ${quote(cli)} automations edit ${quote(timer.id)} --environment local --json --enabled. Rerun ${retry} and observe a natural tick in ${session}.` };
  return { ready: true };
}

export function portableOrcaReceipt(config: FactoryConfig, state: CoreState, id: string, schedule: PortableDeclaration,
  owner: string, session: string, cli: string): ScheduleObservation | undefined {
  const host = inspectOrcaStartup(cli);
  const { id: workspace } = orcaStartupWorkspace(host, config.root, session);
  if (!workspace) return;
  const previous = Object.values(state.schedules ?? {}).find(row => row.scheduleId === id && row.backend === 'orca');
  const result = inspectPortableTimer({ config, installation: state.installation.id, cli, host },
    { id, schedule, workspace, session, recordedTimer: previous?.schedulerId });
  if (!result.ready) return;
  const { timer } = result;
  return { installationId: state.installation.id, scheduleId: id, backend: 'orca', schedulerId: timer.id,
    orcaCli: cli, observedAt: new Date().toISOString(), source: 'Verified Orca Workspace Automation Chat + Reuse', availability: 'observed',
    enabled: timer.enabled, nextRunAt: timer.nextRunAt == null ? null : new Date(timer.nextRunAt).toISOString(),
    ownerSession: owner, recipients: { [schedule.audience[0]]: session },
    acceptedRevision: effectiveScheduleRevision(config, schedule), timing: schedule.timing, contents: schedule.contents };
}

/** Scheduled runs use the retained owner receipt and the exact local chat before sending YAML work. */
export function admitPortableOrca(config: FactoryConfig, id: string) {
  const state = coreStore(config).read();
  const declared = config.scheduling?.schedules[id];
  const receipt = recordedWorkspaceTimer(state, id);
  if (declared?.backend !== 'ade' && !receipt?.configAdeOverride) return false;
  if (!receipt || receipt.installationId !== state?.installation.id) {
    throw new VerbRefusal('Orca scheduled run requires a verified workspace timer receipt.');
  }
  const schedule = declared && transferSchedule(declared);
  if (!schedule?.enabled || !portableAdmissionOpen(config)) throw new VerbRefusal('Orca scheduled run skipped by current configuration or STOP.');
  verifyPortableAdmission(config, id, schedule, receipt);
  if (!portableAdmissionOpen(config)) throw new VerbRefusal('Orca scheduled run skipped by STOP.');
  return true;
}

function recordedWorkspaceTimer(state: CoreState | undefined, id: string) {
  return Object.values(state?.schedules ?? {}).find(row => row.scheduleId === id && row.backend === 'orca'
    && row.source === 'Verified Orca Workspace Automation Chat + Reuse');
}

function portableAdmissionOpen(config: FactoryConfig) {
  const state = coreStore(config).read();
  return state?.lifecycle === 'initialized' && state.installation.config === selectedConfigSource(config)
    && !state.recovery.hold && !state.stop?.active && !state.maintenance && !state.relocation && !state.restoration;
}

function verifyPortableAdmission(config: FactoryConfig, id: string, schedule: PortableDeclaration, receipt: ScheduleObservation) {
  const cli = orcaScheduleExecutable(true);
  const host = inspectOrcaStartup(cli);
  const owner = resolveBinding(config, schedule.owner);
  const [role] = schedule.audience;
  if (owner.session?.backend !== 'orca' || owner.mismatch || owner.session.sessionId !== receipt.ownerSession) {
    throw new VerbRefusal('Orca scheduled run requires the verified schedule owner.');
  }
  authorize(config, { role: schedule.owner, sessionId: owner.session.sessionId }, 'config.operational');
  const recipient = resolveBinding(config, role);
  if (recipient.session?.backend !== 'orca' || recipient.mismatch || recipient.session.sessionId !== receipt.recipients[role]) {
    throw new VerbRefusal('Orca scheduled run requires the verified reuse chat for the scheduled role.');
  }
  const chat = recipient.session.sessionId;
  const { id: workspace } = orcaStartupWorkspace(host, config.root, chat);
  const timer = host.timer(receipt.schedulerId);
  const profile = config.profiles[config.roles[role].profile];
  if (!workspace || !matchingWorkingTimer(config, id, schedule, receipt, cli, timer, workspace, profile.provider)) {
    throw new VerbRefusal('Orca scheduled run skipped because the verified workspace timer or desired inputs changed.');
  }
  verifyAdmittedReuseChat(host, receipt.schedulerId, workspace, chat);
  if (!observeOrcaChatProfile(host, chat, workspace, profile)?.matches) {
    throw new VerbRefusal('Orca scheduled run skipped because the verified reuse chat or role profile changed.');
  }
}

function verifyAdmittedReuseChat(host: Host, timer: string, workspace: string, chat: string) {
  const runs = host.runs(timer);
  if (!runs || runs.some(run => run.automationId !== timer)) {
    throw new VerbRefusal(`Verify the run history for ${timer} before proceeding.`);
  }
  // Orca records an unassigned scheduled run before executing its precheck.
  const latest = runs.find(run => !undispatchedPrecheck(run, workspace));
  if (!completedReuseRun(latest, chat) || latest.workspaceId !== workspace) {
    throw new VerbRefusal(`Reconcile the existing run and reuse chat for ${timer} before retrying.`);
  }
}

function undispatchedPrecheck(run: Run, workspace: string) {
  return run.trigger === 'scheduled' && run.workspaceId === workspace && run.chatSessionId === null
    && (run.status === 'pending' || run.status === 'skipped_precheck');
}

function matchingWorkingTimer(config: FactoryConfig, id: string, schedule: PortableDeclaration, receipt: ScheduleObservation,
  cli: string, timer: Timer | undefined, workspace: string, provider: string) {
  const timing = orcaScheduleTiming(schedule.timing);
  return timing !== undefined && receipt.orcaCli === cli && receipt.acceptedRevision === effectiveScheduleRevision(config, schedule)
    && matchesTarget(timer, receipt.schedulerId, workspace, provider) && timer.enabled && timer.surface === 'chat' && timer.reuseSession
    && matchesOrcaTiming(timer, timing) && (schedule.timing.kind === 'interval' || !unverifiedOrcaRule(timer.rrule))
    && timer.prompt === schedule.contents.prompt && timer.precheck?.command === schedulePrecheck(config, id, cli);
}
