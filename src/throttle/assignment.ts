import { issueInCooperativeScope } from '../task/cooperative-ownership.js';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import type { Update } from '../task/github-update-input.js';
import { currentResult, pendingPublications } from '../publication/github-body.js';
import { issueProtocolState } from '../publication/github-issue-records.js';
import { requirements } from '../publication/github-requirements.js';
import { githubPages } from '../pr/observation.js';
import { readThrottleLedger, saveThrottleLedger, type ThrottleLedger } from './ledger.js';
import { requireThrottle, throttleKey } from './runtime.js';
import { withThrottleStore } from './store.js';

const issueSchema = z.object({ number: z.number(), state: z.string(), body: z.string().nullable(), html_url: z.url(), pull_request: z.unknown().optional() });

/** Existing ownership validation runs first on the unpersisted state; reservation precedes its write. */
export function withOwnershipThrottle<T>(config: FactoryConfig, input: Update, operation: () => T, role?: string): T {
  const result = operation();
  if (!['assign', 'assign-decision', 'rework'].includes(input.action)) return result;
  const status = requireThrottle(config, input.projectId);
  if (status?.mode !== 'narrow' || input.action === 'assign-decision') return result;
  const target = input.action === 'assign' ? input.targetRole : role;
  const reasons = status.reasons.filter(reason => !reason.visibilityOnly && reason.cap !== null && reason.affectedRoles!.includes(target!));
  if (!reasons.length) return result;
  const cap = Math.min(...reasons.map(reason => reason.cap!));
  const roles = reasons.flatMap(reason => reason.affectedRoles!);
  withThrottleStore(throttleKey(config, input.projectId), path => {
    const ledgerPath = path + '.slots';
    const ledger = readThrottleLedger(ledgerPath);
    const repository = config.githubReadiness!.repository;
    const issues = githubPages(`repos/${repository}/issues?state=all`, issueSchema).filter(issue => issue.pull_request === undefined && issueInCooperativeScope(config.policy, repository, issue.number));
    const results = config.githubReadiness!.taskDefaults!.outcomes.filter(row => row.source === 'result').map(row => row.id);
    const lanes = assignmentLanes(issues, ledger, results, roles, config.githubReadiness!, Boolean(config.policy.labelPrefix));
    if (!lanes.has(input.issue) && lanes.size >= cap) process.stderr.write(`notice: ${lanes.size}/${cap} implementation lanes occupied; proceeding with assignment\n`);
    if (!ledger.assignments.some(slot => slot.issue === input.issue)) ledger.assignments.push({ issue: input.issue, request: input.requestId, assignment: input.action === 'assign' ? input.targetId : null, role: target });
    saveThrottleLedger(ledgerPath, ledger);
  });
  return result;
}

function assignmentLanes(issues: z.infer<typeof issueSchema>[], ledger: ThrottleLedger, results: string[], roles: string[], settings: NonNullable<FactoryConfig['githubReadiness']>, scoped: boolean): Set<number> {
  const states = issues.map(issue => ({ issue, state: issueProtocolState(settings, issue) }));
  ledger.assignments = ledger.assignments.filter(slot => {
    const found = states.find(entry => entry.issue.number === slot.issue);
    if (!found) return true;
    const { state, issue } = found;
    if (issue.state === 'closed') return false;
    if (slot.assignment !== null && (state?.assignment?.id === slot.assignment || state?.assignmentHistory?.some(entry => entry.assignment.id === slot.assignment))) return false;
    return !state?.requests.some(request => request.id === slot.request);
  });
  const visible = scoped ? new Set(issues.map(issue => issue.number)) : undefined;
  const lanes = new Set(ledger.assignments.filter(slot => (!visible || visible.has(slot.issue))
    && (slot.role === undefined || roles.includes(slot.role))).map(slot => slot.issue));
  for (const { state, issue } of states) {
    if (issue.state !== 'open' || !state?.assignment?.active || !roles.includes(state.assignment.role)) continue;
    const progress = state.progress;
    const scopes = results.filter(id => state.assignment!.scope.includes(id));
    const complete = progress && state.requirements.hash === requirements(issue.body!).hash && scopes.length > 0 && scopes.every(id => currentResult(state, id, progress.sha)?.verdict === 'passed') && pendingPublications(state).length === 0;
    if (!complete) lanes.add(issue.number);
  }
  return lanes;
}
