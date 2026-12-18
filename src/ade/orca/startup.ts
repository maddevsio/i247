import { orcaGuidance } from './guidance.js';
import { isAbsolute, resolve } from 'node:path';
import { effectiveScheduleRevision } from '../../schedules/schedule-revision.js';
import type { ScheduleObservation } from '../../config/state/schema.js';
import { coreStore } from '../../config/state/core-store.js';
import { invocationConfigFlag } from '../../config/source.js';
import { inspectPortableTimer, orcaStartupWorkspace, portableSchedule } from './portable-schedule.js';
import { orcaChatProfile } from './chat-profile.js';
import { isDeepStrictEqual } from 'node:util';
import type { Caller } from '../caller.js';
import { inspectOrcaStartup } from './startup-observation.js';
import { observeT3ThreadLifecycle } from '../t3/thread-projection.js';
import type { FactoryConfig } from '../../config/config.js';
import { resolveBinding } from '../../config/state/bindings.js';
import type { Session } from '../../model/session.js';
import { quote } from '../../onboarding/process.js';
import { step, type StartupStep } from '../../onboarding/start.js';
import { readOrcaPlan, type OrcaRolePlan } from './startup-input.js';
import { inspectWorkspaceTimer, tickDelivery, timerSession } from './startup-timer.js';
import { hasReceipt, rolePrompts } from '../../onboarding/startup-prompts.js';

type Host = ReturnType<typeof inspectOrcaStartup>;
type TimerReadback = Extract<ReturnType<typeof inspectWorkspaceTimer>, { next?: never }>;
type Context = { override?: boolean; portable?: { timers: Map<string, ScheduleObservation> }; workspaceNames: string[]; timers: Map<string, TimerReadback>; config: FactoryConfig; selector: string; cliPath: string; installation: string; launcher: string; cli: string; host: Host; retry: string };
type Role = { id: string; plan?: OrcaRolePlan; binding: ReturnType<typeof resolveBinding>; profile: FactoryConfig['profiles'][string] };
type Evidence = { role: string; backend: 'orca' | 't3'; profile: Role['profile']; scheduleOwner: string;
  action: 'launch' | 'reuse' | 'reconcile' | 'bind'; recordedSession?: Session; session?: Session; workspaceId?: string; automationId?: string; binding: boolean; briefing: boolean; counterparts: boolean;
  runs: { id: string; origin: string; sessionId: string; turn: string }[]; next?: string; prompt?: string; recurring?: string };

export type OrcaStartupReport = {
  installation: string; launcher: string; caller: Caller; entrypoint: string; roles: Evidence[];
  retry: string; schedules: { id: string; backend: string; owner: string }[];
  delegates: { role: string; parent: string; profile: Role['profile']; next: string }[];
  example?: { installation: string; roles: Record<string, OrcaRolePlan> }; periodicTemplate?: OrcaRolePlan;
  settings: string;
};

export async function startupOrca(config: FactoryConfig, selector: string, installation: string, cli: string, caller: Caller, path?: string, override = false, explicit = false): Promise<StartupStep> {
  const launcher = process.env.I247_INVOKED_LAUNCHER;
  if (!launcher || !isAbsolute(launcher)) return step('launcher', 'The invoked launcher path is unknown.', `Run startup ${selector} through the installed i247 launcher.`);
  const entry = config.topology.entrypoint;
  const ids = [entry, ...Object.keys(config.topology.actors).filter(id => id !== entry && config.topology.actors[id].placement === 'standalone')];
  const plans = path ? readOrcaPlan(path, installation, ids) : {};
  const portable = ids.some(role => portableSchedule(config, role));
  const retry = startupRetry(launcher, selector, { portable, override, explicit, path });
  const context: Context = { override, retry, config, selector, installation, launcher: quote(launcher), cli: quote(cli), cliPath: cli, host: inspectOrcaStartup(cli),
    timers: new Map<string, TimerReadback>(), workspaceNames: ids.map(id => timerName(installation, id)) };
  if (portable) context.portable = portableContext(context);
  const roles = ids.map(id => ({ id, plan: Object.hasOwn(plans, id) ? plans[id] : undefined,
    profile: config.profiles[config.roles[id].profile], binding: resolveBinding(config, id) }));
  const observations = await Promise.all(roles.map(role => observeRole(context, role)));
  const bindings = observations.map(row => distinctPlacement(row, observations));
  const evidence = bindings.map((row, index) => finishRole(context, roles[index], row, bindings));
  const next = (evidence.find(row => !row.binding && row.next) ?? evidence.find(row => row.next))?.next;
  return {
    ...step(next ? 'orca-startup' : 'orca-ready',
      'Orca startup uses operator host actions and live readback. Task-scoped roles are placed only for assigned work.',
      next ?? `Inspect declared schedule owners with ${scheduleCommand(context)}.`),
    orcaPlan: { installation, launcher, caller, entrypoint: entry, roles: evidence, retry, ...(!portable && legacyExamples(installation, roles)),
      delegates: delegateGuidance(config),
      schedules: Object.entries(config.scheduling?.schedules ?? {}).map(([id, schedule]) => ({ id, backend: schedule.backend, owner: schedule.owner })),
      settings: orcaGuidance.standingWorkspace + ' ' + (portable ? `Workspace, cadence and working prompt are selected from the project and its YAML. Follow the exact timer and role chat readbacks.`
        : `Use ${context.cli} worktree list --environment local --json to locate the intended local workspace ID. Use mode chat for a role without a workspace timer. For mode periodic, supply interval (for example 5m), timezone and the approved instruction. The example duration is for illustration. Keep validation discovery and control ticks separate from the approved recurring role instruction. Record automationId and sessionId from readback to recover interrupted setup. After observing the exact provider, model, effort and any options on the profile used in Orca, record them under observedProfile. For a periodic role, observe the profile on the exact saved automation and record its automationId and observedProfile together.`) },
  };
}

function legacyExamples(installation: string, roles: Role[]): Pick<OrcaStartupReport, 'example' | 'periodicTemplate'> {
  const example: OrcaStartupReport['example'] = {
    installation, roles: Object.fromEntries(roles.filter(role => role.binding.session?.backend !== 't3').map(({ id }) =>
      [id, { mode: 'chat', workspaceId: '<exact existing Orca worktree ID>' }])),
  };
  return { example, periodicTemplate: { mode: 'periodic', workspaceId: '<exact existing Orca worktree ID>',
    interval: '<approved duration, e.g. 5m>', timezone: '<approved timezone>', instruction: '<approved recurring role instruction>' } };
}

function startupRetry(launcher: string, selector: string, { portable, override, explicit, path }: {
  portable: boolean; override: boolean; explicit: boolean; path?: string;
}) {
  const prefix = `${quote(launcher)} startup ${selector}`;
  if (override) return `${prefix} --ade orca --override-config-ade`;
  if (portable) return explicit ? `${prefix} --ade orca` : prefix;
  return `${quote(launcher)} startup --ade orca ${selector} --orca-plan ${path ? quote(resolve(path)) : '<plan.json>'}`;
}

async function observeRole(ctx: Context, role: Role): Promise<Evidence> {
  const { id, binding, plan } = role;
  const session = binding.session;
  const managed = managedRoute(ctx, id);
  const row = initialEvidence(role, managed);
  if (binding.mismatch || binding.registered?.status === 'stale') {
    return { ...row, next: `Reconcile the stale or conflicting ${id} binding with ${stateCommand(ctx)} before proceeding.` };
  }
  if (session?.backend === 't3') {
    return observeT3Role(row, session, plan);
  }
  if (ctx.portable) return observePortableRole(ctx, role, row);
  if (!plan) return { ...row, next: session
    ? `Reconcile the recorded ${session.backend} session ${session.sessionId} for ${id}. Confirm its workspace, profile and chat or periodic intent in --orca-plan before proposing a host action. ${row.scheduleOwner}.`
    : `Operator choice required. Choose an existing Orca workspace and chat or periodic intent for ${id} in --orca-plan. ${row.scheduleOwner}.` };
  if (managed.native && plan.mode === 'periodic') return { ...row, next: `Resolve the declared prompt owner for ${id} (${managed.native}) before configuring an operator-managed timer. Use ${scheduleCommand(ctx)}.` };
  if (role.profile.provider !== 'codex') return { ...row, next: `The existing standalone Orca binding supports native Codex chat. Confirm a supported configured profile for ${id} before launch.` };
  const discovery = `Report your actual live Orca chat session ID and workspace/worktree ${plan.workspaceId} for ${id} in installation ${ctx.installation}. Wait for verified binding before taking role actions.`;
  return plan.mode === 'periodic' ? observePeriodic(ctx, role, row, plan, discovery) : observeChat(ctx, role, row, plan, discovery);
}

function portableContext(ctx: Context) {
  const entries = Object.values(coreStore(ctx.config).read()?.schedules ?? {})
    .filter(row => row.backend === 'orca').map(row => [row.scheduleId, row] as const);
  return { timers: new Map(entries) };
}

function observePortableRole(ctx: Context, role: Role, row: Evidence): Evidence {
  const sessionId = role.binding.session?.sessionId;
  const workspaceId = orcaStartupWorkspace(ctx.host, ctx.config.root, sessionId);
  if (!workspaceId) return { ...row, next: sessionId
    ? `Verify the exact workspace for bound Orca chat ${sessionId} and its Git project before retrying ${ctx.retry}.`
    : `Open the exact project root ${ctx.config.root} as one local Orca workspace and rerun ${ctx.retry}.` };
  if (role.profile.provider !== 'codex') return { ...row, next: `Orca standalone binding requires native Codex chat; ${role.id} uses ${role.profile.provider}.` };
  const plan = { mode: 'chat' as const, workspaceId };
  const entry = portableSchedule(ctx.config, role.id);
  if (!entry?.[1].enabled) return observeOrdinaryPortableChat(ctx, role, row, plan);
  return observePortableRoleTimer(ctx, role, row, plan, entry);
}

function observeOrdinaryPortableChat(ctx: Context, role: Role, row: Evidence, plan: Extract<OrcaRolePlan, { mode: 'chat' }>) {
  const discovery = `You are ${role.id} for installation ${ctx.installation} in workspace ${plan.workspaceId}. Read the startup briefing with ${ctx.launcher} briefing ${ctx.selector} --role ${quote(role.id)} --section startup. Report this chat's session ID and wait for verified role binding.`;
  if (role.binding.session) return observeChat(ctx, role, row, plan, discovery);
  const inventory = ctx.host.agents(plan.workspaceId);
  if (!inventory || inventory.truncated) return { ...row, next: `Verify the complete Orca chat inventory for ${plan.workspaceId} before launch.` };
  const candidates = inventory.agents.filter(agent => agent.kind === 'chat' && agent.agent === role.profile.provider
    && agent.worktreeId === plan.workspaceId && agent.orcaSessionId);
  const observed = candidates.map(agent => ctx.host.transcript(agent.orcaSessionId!));
  if (observed.some(chat => !chat)) return { ...row, next: 'Read the existing Orca chats before retrying launch.' };
  const matching = observed.filter(chat => chat?.entries.some(entry => entry.role === 'user' && entry.text?.trim() === discovery));
  if (matching.length > 1) return { ...row, next: `Multiple chats received the startup prompt for ${role.id}. Reconcile the intended chat before binding.` };
  return observeChat(ctx, role, row, { ...plan, sessionId: matching[0]?.orcaSessionId }, discovery);
}

function observePortableRoleTimer(ctx: Context, role: Role, row: Evidence,
  plan: Extract<OrcaRolePlan, { mode: 'chat' }>, [id, schedule]: NonNullable<ReturnType<typeof portableSchedule>>): Evidence {
  const previous = ctx.portable?.timers.get(id);
  const timer = inspectPortableTimer({ ...ctx, cli: ctx.cliPath },
    { id, schedule, workspace: plan.workspaceId, session: role.binding.session?.sessionId, recordedTimer: previous?.schedulerId });
  const evidence = { ...row, workspaceId: plan.workspaceId, automationId: timer.timer?.id };
  if (!timer.session) {
    return { ...evidence, action: timer.launch ? 'launch' : row.action, next: timer.next };
  }
  const verified = verifyChat(ctx, role, evidence, plan, timer.session);
  if (!verified.binding) return verified;
  const current = { ...verified, recurring: schedule.contents.prompt, runs: scheduledRuns(timer) };
  if (timer.next) return { ...current, next: timer.next };
  if (previous?.enabled && previous.acceptedRevision === effectiveScheduleRevision(ctx.config, schedule)) {
    return current;
  }
  const apply = `${ctx.launcher} schedule apply${invocationConfigFlag(ctx.config)} --id ${id} --role ${schedule.owner} --session <actual-owner-session>`;
  return { ...current, next: `Run ${apply}${ctx.override ? ' --override-config-ade' : ''} to verify and retain the timer receipt.` };
}

function scheduledRuns(timer: Extract<ReturnType<typeof inspectPortableTimer>, { session: string }>) {
  return timer.runs.filter(run => run.status === 'completed' && run.trigger === 'scheduled' && run.chatSessionId === timer.session)
    .map(run => ({ id: run.id, origin: run.trigger, sessionId: timer.session, turn: 'completed' }));
}

function initialEvidence(role: Role, managed: ReturnType<typeof managedRoute>): Evidence {
  const { id, profile, binding, plan } = role;
  const owner = plan?.mode === 'periodic' ? 'operator-managed Orca Workspace Automation' : 'no workspace timer selected';
  return { role: id, backend: binding.session?.backend ?? 'orca', profile, scheduleOwner: [managed.all, plan?.mode === 'periodic' && !managed.native ? owner : ''].filter(Boolean).join('; ') || owner,
    action: 'reconcile', recordedSession: binding.session, workspaceId: plan?.workspaceId, binding: false, briefing: false, counterparts: false, runs: [] };
}

async function observeT3Role(row: Evidence, session: Session, plan?: OrcaRolePlan): Promise<Evidence> {
  const observed = await observeT3ThreadLifecycle(session.sessionId).catch(() => undefined);
  if (!observed || observed.deletedAt || observed.archivedAt || plan) {
    return { ...row, next: `Preserve the existing T3 binding for ${row.role}. Inspect its actual thread and reconcile any different target before proceeding.` };
  }
  return { ...row, session, binding: true, action: 'reuse' };
}

function observePeriodic(ctx: Context, role: Role, row: Evidence, plan: Extract<OrcaRolePlan, { mode: 'periodic' }>, discovery: string) {
  const recorded = role.binding.session?.sessionId;
  const scoped = recorded ? { ...plan, sessionId: recorded } : plan;
  const name = timerName(ctx.installation, role.id);
  const reserved = ctx.workspaceNames.filter(other => other !== name);
  const result = inspectWorkspaceTimer(ctx.host, {
    cli: ctx.cliPath, role: role.id, name, plan: scoped, profile: role.profile, discovery, retry: ctx.retry,
  }, reserved);
  if (!result.timer) return { ...row, action: result.launch ? 'launch' as const : row.action, automationId: result.automationId, next: result.next };
  const timer = { ...row, automationId: result.timer.id };
  ctx.timers.set(role.id, result);
  const latest = timerSession(scoped, result.timer, result.runs, discovery);
  if (!latest.sessionId) return { ...timer, prompt: latest.prompt, next: latest.next };
  if (plan.sessionId && plan.sessionId !== latest.sessionId) return { ...timer, next: changedSession(ctx, role.id) };
  return verifyChat(ctx, role, timer, plan, latest.sessionId);
}

function observeChat(ctx: Context, role: Role, row: Evidence, plan: OrcaRolePlan, discovery: string) {
  const id = plan.sessionId ?? role.binding.session?.sessionId;
  if (id) return verifyChat(ctx, role, row, plan, id);
  const help = ctx.host.help(['agent', 'launch']);
  const args = ['--agent', role.profile.provider, '--worktree', `id:${plan.workspaceId}`, '--model', role.profile.model,
    ...(role.profile.effort ? ['--effort', role.profile.effort] : []), '--prompt', discovery];
  const launch = help?.includes('--surface') && !role.profile.options
    ? `Use ${ctx.cli} agent launch --environment local --json --surface chat ${args.map(quote).join(' ')}.`
    : 'Open a native Chat in the intended workspace with the exact configured profile. If Orca cannot select that profile, report the blocker.';
  return { ...row, action: 'launch' as const, prompt: discovery, next: `Inspect existing chats in ${plan.workspaceId} with ${ctx.cli} agent list --environment local --json before launching. ${launch} If a launch result is lost, inspect existing chats or use the original operation ID with --retry-launch. ${ctx.portable ? `Rerun ${ctx.retry} with the same discovery prompt for readback.` : 'Record the verified sessionId in the plan.'}` };
}

function verifyChat(ctx: Context, role: Role, row: Evidence, plan: OrcaRolePlan, id: string): Evidence {
  const recorded = role.binding.session;
  const chat = ctx.host.chat(id);
  if (chat?.orcaSessionId !== id || chat.places[0].worktreeId !== plan.workspaceId || chat.places[0].agent !== role.profile.provider) {
    return { ...row, next: `Inspect ${ctx.cli} agent show ${quote(id)} --environment local --json. The exact local chat, workspace and provider must match before binding.` };
  }
  const session = { backend: 'orca', sessionId: id, surface: 'chat' } as const;
  const observed = { ...row, session, workspaceId: plan.workspaceId };
  if (recorded && (recorded.sessionId !== id || recorded.backend !== 'orca' || recorded.surface !== 'chat')) {
    return { ...observed, next: changedSession(ctx, role.id) };
  }
  if (!ctx.portable && !profileMatches(plan, role)) return { ...observed, next: profileCheck(role) };
  if (ctx.portable && !isDeepStrictEqual(orcaChatProfile(id, plan.workspaceId), role.profile)) return { ...observed,
    next: `Verify the profile in Orca chat ${id} for ${role.id}. Select ${JSON.stringify(role.profile)} with Speed Fast for serviceTier priority when configured, then rerun startup.` };
  if (recorded) return { ...observed, binding: true, action: 'reuse' };
  const placement = JSON.stringify({ kind: 'standalone', role: role.id, session });
  return { ...observed, action: 'bind', next: `After verifying the host receipt, run ${ctx.launcher} state bind ${ctx.selector} --key ${quote(role.id)} --value ${quote(id)} --placement ${quote(placement)} --text ${quote(`Orca agent show ${id} in ${plan.workspaceId}`)}.` };
}

function timerName(installation: string, role: string) {
  return `i247:${installation}:${role}`;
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
  const plan = role.plan;
  const instruction = plan?.mode === 'periodic' ? plan.instruction : undefined;
  const prompts = rolePrompts(ctx.config, ctx.installation, ctx.launcher, ctx.selector, role.id, row.session, peers, instruction);
  const history = ctx.host.transcript(row.session.sessionId);
  const replies = history?.orcaSessionId === row.session.sessionId ? history.entries.filter(entry => entry.role === 'assistant') : [];
  const briefing = replies.some(entry => hasReceipt(entry.text ?? '', prompts.firstReceipt));
  const first = { ...row, prompt: prompts.first, briefing };
  const missing = Object.keys(peers).filter(id => !peers[id]);
  if (missing.length) return missingCounterparts(first, missing);
  const counterparts = replies.some(entry => hasReceipt(entry.text ?? '', prompts.peerReceipt));
  if (!briefing) return { ...first, counterparts, next: `Send the first-turn handoff to the verified ${role.id} chat and read back its completed briefing and counterpart reply.` };
  if (!counterparts) return { ...first, prompt: prompts.counterpart, next: `Send the counterpart verification prompt to the verified ${role.id} chat and read back its counterpart reply.` };
  const initialized = { ...first, prompt: undefined, counterparts, recurring: prompts.recurring };
  if (ctx.portable) return { ...initialized, recurring: row.recurring, next: row.next };
  const observed = ctx.timers.get(role.id);
  return observed && prompts.recurring && prompts.tickReceipt ? {
    ...initialized, ...tickDelivery(observed.timer, observed.runs, row.session.sessionId, prompts.recurring, prompts.tickReceipt),
  } : initialized;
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
  return { all: routes.map(describe).join('; '), native: routes.filter(([, schedule]) => schedule.enabled && schedule.backend !== 'i247').map(describe).join('; ') };
}

function delegateGuidance(config: FactoryConfig) {
  return Object.entries(config.topology.actors).flatMap(([role, actor]) => actor.placement === 'delegate' ? [{
    role, parent: actor.parent!, profile: config.profiles[config.roles[role].profile],
    next: `Wait for a task assignment under ${actor.parent} using the configured profile.`,
  }] : []);
}

function profileMatches(plan: OrcaRolePlan, role: Role) {
  return isDeepStrictEqual(plan.observedProfile, role.profile);
}
function profileCheck(role: Role) {
  return `Read back the exact configured profile for ${role.id} in Orca and record observedProfile in the plan. If the model, effort or options cannot be verified, stop at this step.`;
}
function changedSession(ctx: Context, role: string) {
  return `The actual chat for ${role} has changed. Reconcile the recorded session and automation history with ${stateCommand(ctx)} before sending working prompts.`;
}
function stateCommand(ctx: Context) {
  return `${ctx.launcher} state status ${ctx.selector}`;
}
function scheduleCommand(ctx: Context) {
  return `${ctx.launcher} schedule status ${ctx.selector}`;
}
