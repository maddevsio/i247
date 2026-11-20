import { issueReadiness } from '../pr/issue-readiness.js';
import type { prStatus } from '../pr/pr-readiness.js';
import { decisionsFor } from '../publication/decisions.js';
import { currentDecision, pendingPublications, replaceBodyState, type BodyState } from '../publication/github-body.js';
import type { HistoryProtection } from '../publication/github-history.js';
import { requirements } from '../publication/github-requirements.js';
import type { IssueResponse } from './github-update-input.js';
import { managedSection } from '../cli/markdown-source.js';
import { type ReadinessConfig } from '../pr/pr-observation.js';

const cell = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replace(/[\r\n]/g, ' ');

export function issueBody(before: IssueResponse, state: BodyState, settings: ReadinessConfig, protection: HistoryProtection, status?: ReturnType<typeof prStatus>): string {
  return replaceBodyState(before.body, state, settings.metadataBudgetBytes,
    body => executionSection(before, state, settings, status ? issueReadiness(body, status) : body), protection);
}

function executionSection(before: IssueResponse, state: BodyState, settings: ReadinessConfig, body: string) {

  const pending = pendingPublications(state);
  const currentRequirements = requirements(before.body, settings.taskSections).hash === state.requirements.hash;
  const start = '<!-- project-24-7:execution:start -->';
  const end = '<!-- project-24-7:execution:end -->';
  const lines = [start, '| Field | Current slice status |', '| --- | --- |',
    '| Readiness | ❔ unknown — no automatic ready/merge grant; product acceptance is separate |',
    `| Owner | ${cell(state.assignment?.active ? state.assignment.owner : 'Unassigned')} |`,
    `| Wait | ${cell(currentRequirements ? state.progress?.reason ?? 'Current owner result/decision pending' : 'Requirements changed; explicit reconciliation required')} |`,
    `| Next | ${cell(executionNext(state, currentRequirements, pending))} |`,
    `| Publication | ${pending.length ? '⏳ pending — recorded result retained; same request retry required' : 'No pending publication operation'} |`,
    `| Source | ${state.progress?.at ?? state.updatedAt}; historical GitHub report, not live T3 alarm state |`];
  lines.push(...decisionRows(state, settings, currentRequirements));
  lines.push(end);
  const section = managedSection(body, start, end);
  return section ? body.slice(0, section.start) + lines.join('\n') + body.slice(section.end) : lines.join('\n') + '\n\n' + body;
}

function executionNext(state: BodyState, currentRequirements: boolean, pending: ReturnType<typeof pendingPublications>) {
  if (pending.length) return `Retry the same operation: ${pending.map(r => r.id).join(', ')}`;
  if (!currentRequirements) return 'Existing owner reconciles current MAIN requirements';
  return state.progress?.next ?? 'Assigned owner supplies current scoped evidence';
}

function decisionRows(state: BodyState, settings: ReadinessConfig, currentRequirements: boolean) {
  if (!state.decisions.length) return [];
  const lines = ['', '| Scope / role | Decision | SHA / cycle |', '| --- | --- | --- |'];
  for (const decision of state.decisions) {
    const effective = currentRequirements ? currentDecision(state, decision.purpose, decision.scope[0], decision.sha, decisionsFor(settings)[decision.purpose]?.roles) : null;
    const status = effective?.id === decision.id ? decisionLabel(decision.verdict) : '❔ unknown — stale, revoked or publication pending';
    lines.push(`| ${cell(decision.scope.join(', '))} / ${cell(decision.role)} | ${status}: ${cell(decision.reason)} | ${decision.sha} / ${decision.workCycle} |`);
  }
  return lines;
}

function decisionLabel(verdict: BodyState['decisions'][number]['verdict']): string {
  if (verdict === 'passed') return '✅ passed';
  return verdict === 'failed' ? '❌ failed' : '⛔ blocked';
}
