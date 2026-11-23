import { millisecondsPerHour } from '../model/time-units.js';
import { z } from 'zod';
import { currentResult, type BodyState, type triageAction, type triageSchema } from '../publication/github-body.js';
import { stalledThresholds, type stalledAdviceSchema, type FactoryConfig } from '../config/config.js';
import { authorize, type Actor } from '../config/authorization.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { stalledAdvice } from './stalled-advice.js';

export const stalledHint = 'Use the selected stalled-task advice; record any operator decision with task-triage.';

type Thresholds = Omit<z.infer<typeof stalledThresholds>, 'advice'> & { advice?: z.input<typeof stalledAdviceSchema> };

/** Bounded metadata is the sole return history; absent history is never reconstructed from GitHub. */
export function stalledSignal(state: BodyState | null, configured?: Thresholds, now = Date.now()) {
  if (!state?.assignment?.active) return null;
  const assignment = state.assignment;
  const triage = state.triage?.assignmentId === assignment.id ? state.triage : undefined;
  const baseline = triage?.at ?? assignment.at;
  const decisions = state.decisions.filter(d => Date.parse(d.at) >= Date.parse(assignment.at) && published(state, d.id));
  const ownReturns = decisions.filter(d => d.verdict === 'failed' && Date.parse(d.at) > Date.parse(baseline)).length;
  const externalReturns = decisions.filter(d => externalReturn(state, decisions, d, baseline)).length;
  const ageHours = Math.max(0, (now - Date.parse(baseline)) / millisecondsPerHour);
  const counts = { ownReturns, externalReturns, ageHours };
  const limits = configured ?? stalledThresholds.parse({});
  const active = ownReturns >= limits.ownReturns || externalReturns >= limits.externalReturns || ageHours >= limits.afterHours;
  const totalAgeHours = Math.max(0, (now - Date.parse(assignment.at)) / millisecondsPerHour);
  const advice = stalledAdvice(counts, active, limits, configured?.advice);
  const ageBaseline = triage ? 'triage' as const : 'assignment' as const;
  return { ...counts, since: baseline, totalAgeHours, ageBaseline,
    advice, reaction: stalledReaction(state, triage),
    line: stalledLine(counts, totalAgeHours, ageBaseline, advice, active) };
}

function stalledLine(counts: z.infer<typeof triageSchema>['counts'], totalAgeHours: number, ageBaseline: 'triage' | 'assignment', advice: ReturnType<typeof stalledAdvice>, active: boolean) {
  if (!active) return null;
  const { ownReturns, externalReturns, ageHours } = counts;
  return `⚠ stalled: ${ownReturns + externalReturns} returns (${ownReturns} own, ${externalReturns} external), total age ${totalAgeHours.toFixed(1)}h; baseline age ${ageHours.toFixed(1)}h since ${ageBaseline}${advice ? ` — ${advice.action}` : ' — triage'}`;
}

/** Acknowledgement is not progress: require a subsequent published, current passed result. */
function stalledReaction(state: BodyState, triage: BodyState['triage']) {
  if (!triage) return null;
  const execution = state.execution?.assignmentId === state.assignment!.id && state.execution.workCycle === state.assignment!.workCycle ? state.execution : null;
  const progress = state.progress;
  const result = progress && Date.parse(progress.at) > Date.parse(triage.at)
    ? state.assignment!.scope.map(scope => currentResult(state, scope, progress.sha)).find(row => row?.verdict === 'passed') : undefined;
  return { at: triage.at, action: triage.action, reason: triage.reason, nextExpectedProof: execution?.next ?? null,
    outcome: result ? 'progress-observed' as const : 'unknown' as const,
    proof: result ? { at: progress!.at, sha: progress!.sha, outcome: result.id, evidence: result.evidence } : null };
}

export function stalledReactionLine(reaction: NonNullable<ReturnType<typeof stalledSignal>>['reaction']) {
  if (!reaction) return '';
  return `Triage ${reaction.action}: ${reaction.reason}; next proof: ${reaction.nextExpectedProof ?? 'unknown'}; outcome: ${reaction.outcome}`.replace(/[\r\n]+/g, ' ');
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
  const counts = stalledSignal(state, settings.stalled, Date.parse(now))!;
  state.triage = { requestId: input.requestId, assignmentId: state.assignment.id, at: now, action: input.decision, reason: input.reason,
    role: actor.role, sessionId: actor.sessionId, counts: { ownReturns: counts.ownReturns, externalReturns: counts.externalReturns, ageHours: counts.ageHours } };
}

export function triageNotification(issue: number, triage: z.infer<typeof triageSchema>) {
  const { counts, action, reason } = triage;
  return `Notify supervisor: #${issue}: ${counts.ownReturns} own, ${counts.externalReturns} external, ${counts.ageHours.toFixed(1)}h; ${action}: ${reason.replace(/[\r\n]+/g, ' ')}`;
}
