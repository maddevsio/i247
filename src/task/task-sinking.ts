import { z } from 'zod';
import type { BodyState, triageAction, triageSchema } from '../publication/github-body.js';
import { sinkingThresholds, type FactoryConfig } from '../config/config.js';
import { authorize, type Actor } from '../config/authorization.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { stalledAdvice, type stalledAdviceSchema } from './stalled-advice.js';

export const sinkingHint = 'Stalled task procedure: own returns → quality: restart or tighter review; external returns or age → scope: split or reprioritize for earlier delivery. Take exactly one task-triage action; notify the supervisor in one line (task, counters, action, reason).';

type Thresholds = z.infer<typeof sinkingThresholds> & { advice?: z.input<typeof stalledAdviceSchema> };

/** Bounded metadata is the sole return history; absent history is never reconstructed from GitHub. */
export function sinkingSignal(state: BodyState | null, configured?: Thresholds, now = Date.now()) {
  if (!state?.assignment?.active) return null;
  const assignment = state.assignment;
  const triage = state.triage?.assignmentId === assignment.id ? state.triage : undefined;
  const baseline = triage?.at ?? assignment.at;
  const decisions = state.decisions.filter(d => Date.parse(d.at) >= Date.parse(assignment.at) && published(state, d.id));
  const ownReturns = decisions.filter(d => d.verdict === 'failed' && Date.parse(d.at) > Date.parse(baseline)).length;
  const externalReturns = decisions.filter(d => externalReturn(state, decisions, d, baseline)).length;
  const ageHours = Math.max(0, (now - Date.parse(baseline)) / 3600000);
  const counts = { ownReturns, externalReturns, ageHours };
  const limits = configured ?? sinkingThresholds.parse({});
  const active = ownReturns >= limits.ownReturns || externalReturns >= limits.externalReturns || ageHours >= limits.afterHours;
  const totalAgeHours = Math.max(0, (now - Date.parse(assignment.at)) / 3600000);
  return { ...counts, since: baseline, totalAgeHours, ageBaseline: triage ? 'triage' as const : 'assignment' as const,
    advice: stalledAdvice(counts, active, limits, configured?.advice),
    line: active ? `⚠ stalled: ${ownReturns + externalReturns} returns (${ownReturns} own, ${externalReturns} external), age ${ageHours.toFixed(1)}h — triage` : null };
}

function published(state: BodyState, id: string) {
  return state.requests.some(r => r.id === id && r.publication?.status === 'published' && r.publication.error === null);
}

function externalReturn(state: BodyState, decisions: BodyState['decisions'], decision: BodyState['decisions'][number], baseline: string) {
  if (decision.verdict !== 'passed' || decisions.some(d => d.pr === decision.pr && d.sha === decision.sha && d.verdict === 'failed')) return false;
  const recheck = decisions.find(d => d.pr === decision.pr && d.purpose === decision.purpose && d.role === decision.role && d.sha !== decision.sha && Date.parse(d.at) > Date.parse(decision.at));
  const revoked = state.requests.find(r => r.publication?.pr === decision.pr && r.publication.sha !== decision.sha
    && r.publication.status === 'published' && r.publication.error === null && r.command?.startedAt === decision.revokedAt);
  const timestamp = (value: string | undefined) => value === undefined ? Infinity : Date.parse(value);
  const at = Math.min(timestamp(recheck?.at), timestamp(revoked?.command!.startedAt));
  return Number.isFinite(at) && at > Date.parse(baseline);
}

/** Triage records a decision only; priority, scope and ownership still use their own commands. */
export function recordTriage(config: FactoryConfig, actor: Actor, input: { requestId: string; decision: z.infer<typeof triageAction>; reason: string }, state: BodyState, settings: ReadinessConfig, now: string) {
  authorize(config, actor, 'task.triage');
  if (!state.assignment?.active) throw new VerbRefusal('Active implementer assignment required for triage');
  const counts = sinkingSignal(state, settings.sinking, Date.parse(now))!;
  state.triage = { requestId: input.requestId, assignmentId: state.assignment.id, at: now, action: input.decision, reason: input.reason,
    role: actor.role, sessionId: actor.sessionId, counts: { ownReturns: counts.ownReturns, externalReturns: counts.externalReturns, ageHours: counts.ageHours } };
}

export function triageNotification(issue: number, triage: z.infer<typeof triageSchema>) {
  const { counts, action, reason } = triage;
  return `Notify supervisor: #${issue}: ${counts.ownReturns} own, ${counts.externalReturns} external, ${counts.ageHours.toFixed(1)}h; ${action}: ${reason.replace(/[\r\n]+/g, ' ')}`;
}
