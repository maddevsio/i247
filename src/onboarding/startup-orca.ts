import { isAbsolute, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Caller } from '../ade/caller.js';
import { inspectOrcaStartup } from '../ade/orca/startup-observation.js';
import { observeT3ThreadLifecycle } from '../ade/t3/thread-projection.js';
import type { FactoryConfig } from '../config/config.js';
import { resolveBinding } from '../config/state/bindings.js';
import type { Session } from '../model/session.js';
import { quote } from './process.js';
import { step, type StartupStep } from './start.js';
import { readOrcaPlan, type OrcaRolePlan } from './startup-orca-input.js';
import { inspectWorkspaceTimer, tickDelivery, timerSession } from './startup-orca-timer.js';
import { hasReceipt, rolePrompts } from './startup-prompts.js';

type Host = ReturnType<typeof inspectOrcaStartup>;
type TimerReadback = Extract<ReturnType<typeof inspectWorkspaceTimer>, { next?: never }>;
type Context = { workspaceNames: string[]; timers: Map<string, TimerReadback>; config: FactoryConfig; selector: string; installation: string; launcher: string; cli: string; host: Host };
type Role = { id: string; plan?: OrcaRolePlan; binding: ReturnType<typeof resolveBinding>; profile: FactoryConfig['profiles'][string] };
type Evidence = { role: string; backend: 'orca' | 't3'; profile: Role['profile']; scheduleOwner: string;
  session?: Session; workspaceId?: string; automationId?: string; binding: boolean; briefing: boolean; counterparts: boolean;
  runs: { id: string; origin: string; sessionId: string; turn: string }[]; next?: string; prompt?: string; recurring?: string };

export type OrcaStartupReport = {
  installation: string; launcher: string; caller: Caller; entrypoint: string; roles: Evidence[];
  retry: string; schedules: { id: string; backend: string; owner: string }[]; example: { installation: string; roles: Record<string, { mode: string; workspaceId: string }> };
  settings: string;
};

export async function startupOrca(config: FactoryConfig, selector: string, installation: string, cli: string, caller: Caller, path?: string): Promise<StartupStep> {
  const launcher = process.env.I247_INVOKED_LAUNCHER;
  if (!launcher || !isAbsolute(launcher)) return step('launcher', 'The invoked launcher path is unknown.', `Run startup ${selector} through the installed i247 launcher.`);
  const entry = config.topology.entrypoint;
  const ids = [entry, ...Object.keys(config.topology.actors).filter(id => id !== entry && config.topology.actors[id].placement === 'standalone')];
  const plans = path ? readOrcaPlan(path, installation, ids) : {};
  const context = { config, selector, installation, launcher: quote(launcher), cli: quote(cli), host: inspectOrcaStartup(cli),
    timers: new Map<string, TimerReadback>(), workspaceNames: ids.map(id => timerName(installation, id)) };
  const roles = ids.map(id => ({ id, plan: Object.hasOwn(plans, id) ? plans[id] : undefined,
    profile: config.profiles[config.roles[id].profile], binding: resolveBinding(config, id) }));
  const observations = await Promise.all(roles.map(role => observeRole(context, role)));
  const bindings = observations.map(row => distinctPlacement(row, observations));
  const evidence = bindings.map((row, index) => finishRole(context, roles[index], row, bindings));
  const next = (evidence.find(row => !row.binding && row.next) ?? evidence.find(row => row.next))?.next;
  const plan = {
    installation, roles: Object.fromEntries(roles.filter(role => role.binding.session?.backend !== 't3').map(({ id }) =>
      [id, { mode: 'chat', workspaceId: '<exact existing Orca worktree ID>' }])),
  };
  const retry = `${context.launcher} startup --ade orca ${selector} --orca-plan ${path ? quote(resolve(path)) : '<plan.json>'}`;
  return {
    ...step(next ? 'orca-startup' : 'orca-ready',
      'Orca startup uses operator host actions and live readback. Delegates are placed only for assigned work.',
      next ?? `Inspect declared schedule owners with ${scheduleCommand(context)}.`),
    orcaPlan: { installation, launcher, caller, entrypoint: entry, roles: evidence, retry, example: plan,
      schedules: Object.entries(config.scheduling?.schedules ?? {}).map(([id, schedule]) => ({ id, backend: schedule.backend, owner: schedule.owner })),
      settings: `Use ${context.cli} worktree list --environment local --json to locate the intended local workspace ID. Use mode chat for a role without a workspace timer. For mode periodic, supply interval (for example 5m), timezone and the approved instruction. Record automationId and sessionId from readback to recover interrupted setup. After observing the exact provider, model, effort and any options on the profile used in Orca, record them under observedProfile.` },
  };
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
  if (!plan) return { ...row, next: `Choose an existing Orca workspace and chat or periodic intent for ${id} in --orca-plan. Preserve any existing binding; ${row.scheduleOwner}.` };
  if (managed && plan.mode === 'periodic') return { ...row, next: `Resolve the declared prompt owner for ${id} (${managed}) before configuring an operator-managed timer. Use ${scheduleCommand(ctx)}.` };
  if (role.profile.provider !== 'codex') return { ...row, next: `The existing standalone Orca binding supports native Codex chat. Confirm a supported configured profile for ${id} before launch.` };
  const discovery = `Report your actual live Orca chat session ID and workspace/worktree ${plan.workspaceId} for ${id} in installation ${ctx.installation}. Wait for verified binding before taking role actions.`;
  return plan.mode === 'periodic' ? observePeriodic(ctx, role, row, plan, discovery) : observeChat(ctx, role, row, plan, discovery);
}

function initialEvidence(role: Role, managed: string): Evidence {
  const { id, profile, binding, plan } = role;
  const owner = plan?.mode === 'periodic' ? 'operator-managed Orca Workspace Automation' : 'no workspace timer selected';
  return { role: id, backend: binding.session?.backend ?? 'orca', profile, scheduleOwner: managed || owner,
    binding: false, briefing: false, counterparts: false, runs: [] };
}

async function observeT3Role(row: Evidence, session: Session, plan?: OrcaRolePlan): Promise<Evidence> {
  const observed = await observeT3ThreadLifecycle(session.sessionId).catch(() => undefined);
  if (!observed || observed.deletedAt || observed.archivedAt || plan) {
    return { ...row, next: `Preserve the existing T3 binding for ${row.role}. Inspect its actual thread and reconcile any different target before proceeding.` };
  }
  return { ...row, session, binding: true };
}

function observePeriodic(ctx: Context, role: Role, row: Evidence, plan: Extract<OrcaRolePlan, { mode: 'periodic' }>, discovery: string) {
  const recorded = role.binding.session?.sessionId;
  const scoped = recorded ? { ...plan, sessionId: recorded } : plan;
  const name = timerName(ctx.installation, role.id);
  const reserved = ctx.workspaceNames.filter(other => other !== name);
  const result = inspectWorkspaceTimer(ctx.host, ctx.cli, scoped, name, role.profile, discovery, reserved);
  if (!result.timer) return { ...row, prompt: discovery, next: result.next };
  const timer = { ...row, automationId: result.timer.id };
  if (!profileMatches(plan, role)) return { ...timer, next: profileCheck(role) };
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
  return { ...row, prompt: discovery, next: `Inspect existing chats in ${plan.workspaceId} with ${ctx.cli} agent list --environment local --json before launching. ${launch} If a launch result is lost, inspect existing chats or use the original operation ID with --retry-launch. Record the verified sessionId in the plan.` };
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
  if (!profileMatches(plan, role)) return { ...observed, next: profileCheck(role) };
  if (recorded) return { ...observed, binding: true };
  const placement = JSON.stringify({ kind: 'standalone', role: role.id, session });
  return { ...observed, next: `After verifying the host receipt, run ${ctx.launcher} state bind ${ctx.selector} --key ${quote(role.id)} --value ${quote(id)} --placement ${quote(placement)} --text ${quote(`Orca agent show ${id} in ${plan.workspaceId}`)}.` };
}

function timerName(installation: string, role: string) {
  return `i247:${installation}:${role}`;
}

function distinctPlacement(row: Evidence, observations: Evidence[]): Evidence {
  const other = observations.find(peer => peer.role !== row.role && (
    (row.session?.backend === 'orca' && peer.session?.backend === 'orca' && peer.session.sessionId === row.session.sessionId)
    || (row.automationId && peer.automationId === row.automationId)));
  if (!other) return row;
  return { ...row, binding: false, prompt: undefined,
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
  if (Object.values(peers).some(peer => !peer)) return { ...first, next: `Verify the remaining standalone bindings before completing ${role.id}'s counterpart readback.` };
  const counterparts = replies.some(entry => hasReceipt(entry.text ?? '', prompts.peerReceipt));
  if (!briefing || !counterparts) return { ...first, counterparts, next: `Send the first-turn handoff to the verified ${role.id} chat and read back its completed briefing and counterpart reply.` };
  const initialized = { ...first, counterparts, recurring: prompts.recurring };
  const observed = ctx.timers.get(role.id);
  return observed && prompts.recurring && prompts.tickReceipt ? {
    ...initialized, ...tickDelivery(observed.timer, observed.runs, row.session.sessionId, prompts.recurring, prompts.tickReceipt),
  } : initialized;
}

function managedRoute(ctx: Context, id: string) {
  const routes = Object.entries(ctx.config.scheduling?.schedules ?? {}).filter(([, schedule]) => schedule.audience.includes(id));
  return routes.filter(([, schedule]) => schedule.backend !== 'i247').map(([key, schedule]) =>
    `${key}: ${schedule.backend} owner ${schedule.owner}${schedule.backend === 'orca' ? ' (exact bound bot chat, schedule apply)' : ' (T3 schedule status)'}`).join('; ');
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
