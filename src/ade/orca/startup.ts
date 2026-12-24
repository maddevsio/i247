import { orcaSupervisorContact } from './supervisor-contact.js';
import { orcaStandaloneProfileProblem } from './standalone-profile.js';
import { orcaGuidance } from './guidance.js';
import { isAbsolute } from 'node:path';
import { effectiveScheduleRevision } from '../../schedules/schedule-revision.js';
import type { ScheduleObservation } from '../../config/state/schema.js';
import { coreStore } from '../../config/state/core-store.js';
import { invocationConfigFlag } from '../../config/source.js';
import { inspectPortableTimer, orcaStartupWorkspace, portableSchedule } from './portable-schedule.js';
import { profileRepair } from './startup-profile-repair.js';
import { matchesOrcaProfile, orcaChatProfile } from './chat-profile.js';
import type { Caller } from '../caller.js';
import { inspectOrcaStartup } from './startup-observation.js';
import { observeT3ThreadLifecycle } from '../t3/thread-projection.js';
import type { FactoryConfig } from '../../config/config.js';
import { resolveBinding } from '../../config/state/bindings.js';
import type { Session } from '../../model/session.js';
import { quote } from '../../onboarding/process.js';
import { step, type StartupStep } from '../../onboarding/start.js';
import { hasReceipt, rolePrompts } from '../../onboarding/startup-prompts.js';

type Host = ReturnType<typeof inspectOrcaStartup>;
type ChatPlacement = { workspaceId: string; sessionId?: string };
type Context = { override?: boolean; receipts: Map<string, ScheduleObservation>; config: FactoryConfig; selector: string; cliPath: string; installation: string; launcher: string; cli: string; host: Host; retry: string };
type Role = { id: string; binding: ReturnType<typeof resolveBinding>; profile: FactoryConfig['profiles'][string] };
type Evidence = { role: string; backend: 'orca' | 't3'; profile: Role['profile']; scheduleOwner: string;
  action: 'launch' | 'reuse' | 'reconcile' | 'bind'; recordedSession?: Session; session?: Session; workspaceId?: string; automationId?: string; binding: boolean; briefing: boolean; counterparts: boolean;
  timerApply?: { id: string; owner: string; enabled: boolean };
  calendar?: { expression: string; timezone: string };
  runs: { id: string; origin: string; sessionId: string; turn: string }[]; next?: string; prompt?: string; recurring?: string };

export type OrcaStartupReport = {
  installation: string; launcher: string; caller: Caller; entrypoint: string; roles: Evidence[];
  retry: string; schedules: { id: string; backend: string; owner: string }[];
  delegates: { role: string; parent: string; profile: Role['profile']; next: string }[];
  settings: string;
  supervisorContact?: string;
};

export async function startupOrca(config: FactoryConfig, selector: string, installation: string, cli: string, caller: Caller, { override = false, explicit = false } = {}): Promise<StartupStep> {
  const launcher = process.env.I247_INVOKED_LAUNCHER;
  if (!launcher || !isAbsolute(launcher)) return step('launcher', 'The invoked launcher path is unknown.', `Run startup ${selector} through the installed i247 launcher.`);
  const entry = config.topology.entrypoint;
  const ids = [entry, ...Object.keys(config.topology.actors).filter(id => id !== entry && config.topology.actors[id].placement === 'standalone')];
  const retry = startupRetry(launcher, selector, explicit, override);
  const context: Context = { override, retry, config, selector, installation, launcher: quote(launcher),
    cli: quote(cli), cliPath: cli, host: inspectOrcaStartup(cli), receipts: scheduleReceipts(config) };
  const roles = ids.map(id => ({ id, profile: config.profiles[config.roles[id].profile], binding: resolveBinding(config, id) }));
  const observations = await Promise.all(roles.map(role => observeRole(context, role)));
  const bindings = observations.map(row => distinctPlacement(row, observations));
  const evidence = bindings.map(({ timerApply, ...row }, index) => {
    const finished = finishRole(context, roles[index], row, bindings);
    if (!timerApply || !row.binding) return finished;
    const owner = bindings.find(peer => peer.role === timerApply.owner && peer.binding)?.session;
    if (owner && finished.next) return finished;
    const hint = timerApplyHint(context, timerApply, owner);
    return { ...finished, next: finished.next ? `${finished.next} ${hint}` : hint };
  });
  const next = (evidence.find(row => !row.binding && row.next) ?? evidence.find(row => row.next))?.next;
  return {
    ...step(next ? 'orca-startup' : 'orca-ready',
      'Orca startup uses operator host actions and live readback. Task-scoped roles are placed only for assigned work.',
      next ?? `Inspect declared schedule owners with ${scheduleCommand(context)}.`),
    orcaPlan: { installation, launcher, caller, entrypoint: entry, roles: evidence, retry,
      ...(ids.some(id => config.roles[id].permissions.includes('task.assign')) && {
        supervisorContact: orcaSupervisorContact(config, caller, selector,
          (role, id) => bindings.some(row => row.role === role && row.binding && row.session!.sessionId === id)),
      }),
      delegates: delegateGuidance(config),
      schedules: Object.entries(config.scheduling?.schedules ?? {}).map(([id, schedule]) => ({ id, backend: schedule.backend, owner: schedule.owner })),
      settings: `${orcaGuidance.standingWorkspace} Roles, profiles and desired schedules come from the selected YAML. Verify the workspace, role chats and any native timers through Orca readback.` },
  };
}

function startupRetry(launcher: string, selector: string, explicit: boolean, override: boolean) {
  return `${quote(launcher)} startup ${selector}${explicit ? ' --ade orca' : ''}${override ? ' --override-config-ade' : ''}`;
}

async function observeRole(ctx: Context, role: Role): Promise<Evidence> {
  const { id, binding } = role;
  const session = binding.session;
  const managed = managedRoute(ctx, id);
  const row = initialEvidence(role, managed);
  if (binding.mismatch || binding.registered?.status === 'stale') {
    return { ...row, next: `Reconcile the stale or conflicting ${id} binding with ${stateCommand(ctx)} before proceeding.` };
  }
  if (session?.backend === 't3') {
    return observeT3Role(row, session);
  }
  if (session?.surface === 'terminal') {
    return { ...row, next: `The recorded Orca session ${session.sessionId} for ${id} is a terminal. Reconcile the binding with ${stateCommand(ctx)} before selecting a native chat.` };
  }
  return observeOrcaRole(ctx, role, row);
}

function scheduleReceipts(config: FactoryConfig) {
  const entries = Object.values(coreStore(config).read()?.schedules ?? {})
    .filter(row => row.backend === 'orca').map(row => [row.scheduleId, row] as const);
  return new Map(entries);
}

function observeOrcaRole(ctx: Context, role: Role, row: Evidence): Evidence {
  const sessionId = role.binding.session?.sessionId;
  const workspace = orcaStartupWorkspace(ctx.host, ctx.config.root, sessionId);
  if (!workspace.id) return { ...row, next: `${workspace.next} Rerun ${ctx.retry}.` };
  const problem = orcaStandaloneProfileProblem(ctx.config, role.id);
  if (problem) return { ...row, next: problem };
  const placement = { workspaceId: workspace.id };
  row = { ...row, ...placement };
  const entry = portableSchedule(ctx.config, role.id);
  if (!entry?.[1].enabled) return observeOrdinaryChat(ctx, role, row, placement);
  return observePortableRoleTimer(ctx, role, row, placement, entry);
}

function observeOrdinaryChat(ctx: Context, role: Role, row: Evidence, placement: ChatPlacement) {
  const discovery = `You are ${role.id} for installation ${ctx.installation} in workspace ${placement.workspaceId}. Read the startup briefing with ${ctx.launcher} briefing ${ctx.selector} --role ${quote(role.id)} --section startup. Report this chat's session ID and wait for verified role binding.`;
  if (role.binding.session) return observeChat(ctx, role, row, placement, discovery);
  const inventory = ctx.host.agents(placement.workspaceId);
  if (!inventory || inventory.truncated) return { ...row, next: `Verify the complete Orca chat inventory for ${placement.workspaceId} before launch.` };
  const candidates = inventory.agents.filter(agent => agent.kind === 'chat' && agent.agent === role.profile.provider
    && agent.worktreeId === placement.workspaceId && agent.orcaSessionId);
  const observed = candidates.map(agent => ({ id: agent.orcaSessionId!, chat: ctx.host.transcript(agent.orcaSessionId!) }));
  const unreadable = observed.find(({ id, chat }) => chat?.orcaSessionId !== id);
  if (unreadable) return { ...row, next: `Read the existing Orca chats before retrying launch. Verify ${ctx.cli} agent read ${quote(unreadable.id)} --environment local --json.` };
  const matching = observed.filter(({ chat }) => chat?.entries.some(entry => entry.role === 'user' && entry.text?.trim() === discovery));
  if (matching.length > 1) return { ...row, next: `Multiple chats received the startup prompt for ${role.id}. Reconcile the intended chat before binding.` };
  return observeChat(ctx, role, row, { ...placement, sessionId: matching[0]?.id }, discovery);
}

function observePortableRoleTimer(ctx: Context, role: Role, row: Evidence,
  placement: ChatPlacement, [id, schedule]: NonNullable<ReturnType<typeof portableSchedule>>): Evidence {
  const previous = ctx.receipts.get(id);
  const timer = inspectPortableTimer({ ...ctx, cli: ctx.cliPath },
    { id, schedule, workspace: placement.workspaceId, session: role.binding.session?.sessionId, recordedTimer: previous?.schedulerId });
  const calendar = schedule.timing.kind !== 'interval' && timer.timer;
  const evidence = { ...row, workspaceId: placement.workspaceId, automationId: timer.timer?.id,
    ...(calendar && { calendar: { expression: calendar.rrule, timezone: calendar.timezone } }) };
  if (!timer.session) {
    return { ...evidence, action: timer.launch ? 'launch' : row.action, next: timer.next };
  }
  if (timer.profileMismatch) {
    return { ...evidence, session: { backend: 'orca', sessionId: timer.session, surface: 'chat' }, next: timer.next };
  }
  const verified = verifyChat(ctx, role, evidence, placement, timer.session);
  if (!verified.binding) return verified;
  const current = { ...verified, recurring: schedule.contents.prompt, runs: scheduledRuns(timer) };
  if (timer.next) return { ...current, next: timer.next };
  if (previous?.enabled && previous.acceptedRevision === effectiveScheduleRevision(ctx.config, schedule)) {
    return current;
  }
  return { ...current, timerApply: { id, owner: schedule.owner, enabled: timer.timer.enabled } };
}

function timerApplyHint(ctx: Context, { id, owner, enabled }: NonNullable<Evidence['timerApply']>, session?: Session) {
  const selector = session ? quote(session.sessionId) : '<actual-owner-session>';
  const apply = `${ctx.launcher} schedule apply${invocationConfigFlag(ctx.config)} --id ${id} --role ${owner} --session ${selector}${ctx.override ? ' --override-config-ade' : ''}`;
  const action = enabled ? 'confirm the enabled timer and retain its receipt' : 'record the disabled timer before enabling it. After enabling, run apply again to confirm it';
  const discovery = session ? '' : ` Verify the bound ${owner} session through host readback and rerun startup to resolve <actual-owner-session>.`;
  return `Run ${apply} to ${action}.${discovery}`;
}

function scheduledRuns(timer: Extract<ReturnType<typeof inspectPortableTimer>, { session: string }>) {
  return timer.runs.filter(run => run.status === 'completed' && run.trigger === 'scheduled' && run.chatSessionId === timer.session)
    .map(run => ({ id: run.id, origin: run.trigger, sessionId: timer.session, turn: 'completed' }));
}

function initialEvidence(role: Role, scheduleOwner: string): Evidence {
  const { id, profile, binding } = role;
  return { role: id, backend: binding.session?.backend ?? 'orca', profile,
    scheduleOwner: scheduleOwner || 'no workspace timer selected', action: 'reconcile', recordedSession: binding.session,
    binding: false, briefing: false, counterparts: false, runs: [] };
}

async function observeT3Role(row: Evidence, session: Session): Promise<Evidence> {
  const observed = await observeT3ThreadLifecycle(session.sessionId).catch(() => undefined);
  if (!observed || observed.deletedAt || observed.archivedAt) {
    return { ...row, next: `Preserve the existing T3 binding for ${row.role}. Inspect its actual thread and reconcile any different target before proceeding.` };
  }
  return { ...row, session, binding: true, action: 'reuse' };
}

function observeChat(ctx: Context, role: Role, row: Evidence, placement: ChatPlacement, discovery: string) {
  const id = placement.sessionId ?? role.binding.session?.sessionId;
  if (id) return verifyChat(ctx, role, row, placement, id);
  if (role.profile.provider === 'claude') {
    return { ...row, next: `Choose an existing native Claude chat in workspace ${placement.workspaceId}. Verify ${role.profile.provider}/${role.profile.model} and the chat session ID, then run ${ctx.launcher} state bind ${ctx.selector} with the standalone placement receipt.` };
  }
  const launch = ordinaryLaunch(ctx, role, placement.workspaceId, discovery);
  if (launch.refusal) return { ...row, next: `${launch.refusal} Rerun ${ctx.retry} after resolving the route.` };
  return { ...row, action: 'launch' as const, prompt: discovery, next: `Inspect existing chats in ${placement.workspaceId} with ${ctx.cli} agent list --environment local --json before launching. ${launch.command} If a launch result is lost, inspect existing chats or use the original operation ID with --retry-launch. Rerun ${ctx.retry} with the same discovery prompt for readback.` };
}

function ordinaryLaunch(ctx: Context, role: Role, workspace: string, discovery: string) {
  const help = ctx.host.help(['agent', 'launch']);
  const { provider, model, effort } = role.profile;
  if (!help?.includes('--surface') || !help.includes('--model') || (effort && !help.includes('--effort'))) {
    return { refusal: 'Native Orca chat launch with the configured model and effort is unavailable on this host. Ask the OWNER to choose a compatible route before changing the profile.' };
  }
  const catalog = ctx.host.models(provider, workspace);
  const models = catalog?.agent === provider ? catalog.models : [];
  const choice = models.find(item => item.id === model);
  if (!choice || (effort && !choice.efforts.some(item => item.value === effort))) {
    const available = models.map(item => `${item.id} (${item.efforts.map(entry => entry.value).join(', ') || 'no explicit effort listed'})`);
    const alternatives = available.length ? ` Reported model and effort choices: ${available.join('; ')}.` : '';
    return { refusal: `The exact Orca workspace model catalog did not confirm ${provider}/${model}${effort ? '/' + effort : ''}.${alternatives} Ask the OWNER to choose a supported profile or a compatible route for the current profile.` };
  }
  const args = ['--agent', provider, '--worktree', `id:${workspace}`, '--model', choice.id,
    ...(effort ? ['--effort', effort] : []), '--prompt', discovery];
  return { command: `Use ${ctx.cli} agent launch --environment local --json --surface chat ${args.map(quote).join(' ')}.` };
}

function verifyChat(ctx: Context, role: Role, row: Evidence, placement: ChatPlacement, id: string): Evidence {
  const recorded = role.binding.session;
  const chat = ctx.host.chat(id);
  if (chat?.orcaSessionId !== id || chat.places[0].worktreeId !== placement.workspaceId || chat.places[0].agent !== role.profile.provider) {
    return { ...row, next: `Inspect ${ctx.cli} agent show ${quote(id)} --environment local --json. The exact local chat, workspace and provider must match before binding.` };
  }
  const session = { backend: 'orca', sessionId: id, surface: 'chat' } as const;
  const observed = { ...row, session, workspaceId: placement.workspaceId };
  const profile = orcaChatProfile(id, placement.workspaceId);
  if (!matchesOrcaProfile(profile, role.profile)) return { ...observed,
    next: profileRepair({ cli: ctx.cliPath, role: role.id, session: id, workspace: placement.workspaceId,
      profile: role.profile, observed: profile, retry: ctx.retry }) };
  if (recorded) return { ...observed, binding: true, action: 'reuse' };
  const receipt = JSON.stringify({ kind: 'standalone', role: role.id, session });
  return { ...observed, action: 'bind', next: `After verifying the host receipt, run ${ctx.launcher} state bind ${ctx.selector} --key ${quote(role.id)} --value ${quote(id)} --placement ${quote(receipt)} --text ${quote(`Orca agent show ${id} in ${placement.workspaceId}`)}.` };
}

function distinctPlacement(row: Evidence, observations: Evidence[]): Evidence {
  const other = observations.find(peer => peer.role !== row.role && (
    (row.session?.backend === 'orca' && peer.session?.backend === 'orca' && peer.session.sessionId === row.session.sessionId)
    || (row.automationId && peer.automationId === row.automationId)));
  if (!other) return row;
  return { ...row, action: 'reconcile', binding: false, prompt: undefined,
    next: `Roles ${row.role} and ${other.role} resolve to the same session or automation. Reconcile the intended ownership and host records before binding or sending prompts.` };
}

function finishRole(ctx: Context, role: Role, row: Evidence, all: Evidence[]): Evidence {
  if (!row.binding || row.session?.backend !== 'orca') return row;
  const peers = Object.fromEntries(all.filter(item => item.role !== role.id).map(item => [item.role, item.binding ? item.session : undefined]));
  const prompts = rolePrompts(ctx.config, ctx.installation, ctx.launcher, ctx.selector, role.id, row.session, peers);
  const history = ctx.host.transcript(row.session.sessionId);
  const replies = history?.orcaSessionId === row.session.sessionId ? history.entries.filter(entry => entry.role === 'assistant') : [];
  const briefing = replies.some(entry => hasReceipt(entry.text ?? '', prompts.firstReceipt));
  const first = { ...row, prompt: prompts.first, briefing };
  const missing = Object.keys(peers).filter(id => !peers[id]);
  if (missing.length) return missingCounterparts(first, missing);
  const counterparts = replies.some(entry => hasReceipt(entry.text ?? '', prompts.peerReceipt));
  if (!briefing) return { ...first, counterparts, next: `Send the first-turn handoff to the verified ${role.id} chat and read back its completed briefing and counterpart reply.` };
  if (!counterparts) return { ...first, prompt: prompts.counterpart, next: `Send the counterpart verification prompt to the verified ${role.id} chat and read back its counterpart reply.` };
  return { ...first, prompt: undefined, counterparts };
}

function missingCounterparts(row: Evidence, missing: string[]): Evidence {
  const next = `Verify the missing standalone bindings for ${missing.join(', ')} before counterpart readback.`;
  if (row.briefing) return { ...row, prompt: undefined, next };
  return { ...row, next: `Send the first-turn briefing to the verified ${row.role} chat. ${next}` };
}

function managedRoute(ctx: Context, id: string) {
  const routes = Object.entries(ctx.config.scheduling?.schedules ?? {}).filter(([, schedule]) =>
    schedule.owner === id || schedule.audience.includes(id));
  function describe([key, schedule]: typeof routes[number]) {
    const path = { ade: 'Orca Workspace Automation with Chat + Reuse', orca: 'exact bound bot chat, schedule apply', t3: 'T3 schedule status', i247: 'i247 digest schedule status' };
    return `${key}: ${schedule.backend} owner ${schedule.owner} (${path[schedule.backend]})`;
  }
  return routes.map(describe).join('; ');
}

function delegateGuidance(config: FactoryConfig) {
  return Object.entries(config.topology.actors).flatMap(([role, actor]) => actor.placement === 'delegate' ? [{
    role, parent: actor.parent!, profile: config.profiles[config.roles[role].profile],
    next: `Wait for a task assignment under ${actor.parent} using the configured profile.`,
  }] : []);
}

function stateCommand(ctx: Context) {
  return `${ctx.launcher} state status ${ctx.selector}`;
}
function scheduleCommand(ctx: Context) {
  return `${ctx.launcher} schedule status ${ctx.selector}`;
}
