import type { Actor } from '../config/authorization.js';
import { ciActionableBrief } from '../ci/ci-brief.js';
import { ciNext, ciSnapshot } from '../ci/ci.js';
import * as issueWriter from '../github/issue-writer.js';
import * as markdownSource from '../cli/markdown-source.js';
import { observeCheckedPr } from './pr-candidate-observation.js';
import { observeCi } from './pr-ci-observation.js';
import type { PrObservation, ReadinessConfig } from './pr-observation.js';
import { github, observePull } from './pr-observation.js';
import type { PublicationObservations } from './pr-publication-types.js';
import { readbackFacts } from './pr-publication-types.js';
import { publishWithJobs, samePull } from './pr-publication.js';
import { end, readinessMarkdown, replaceReadiness, start } from './pr-readiness-markdown.js';
import { prStatus } from './pr-readiness.js';
export function prCheck(config: ReadinessConfig, number: number, expectedHead?: string, observations?: PublicationObservations, actor?: Actor) {
  const completedJobs: NonNullable<Parameters<typeof ciSnapshot>[2]> = new Map();
  return issueWriter.withIssueWriter(config.repository, config.issue,
    () => checkCandidate(config, number, completedJobs, expectedHead, observations, actor));
}

function checkCandidate(config: ReadinessConfig, number: number, completedJobs: NonNullable<Parameters<typeof ciSnapshot>[2]>, expectedHead?: string, observations?: PublicationObservations, actor?: Actor): PublishedCheck | RefusedCheck {
  const observed = observeCheckedPr(config, number, observations, actor);

  const blockers: { criterion: string; owner: string; next: string }[] = [];
  if (expectedHead !== undefined && observed.pull.head.sha !== expectedHead) return { ready: false, complete: false, published: false, changed: false, criteriaReady: false, head: observed.pull.head.sha,
    blockers: [{ criterion: 'Expected candidate SHA is stale', owner: config.bodyWriter, next: 'Reconcile the authorized exact candidate; do not deliver this revision' }] };
  const beforeBody = observed.pull.body ?? '';
  let section;
  try { section = markdownSource.managedSection(beforeBody, start, end); }
  catch { return { ready: false, complete: false, published: false, changed: false, criteriaReady: false, head: observed.pull.head.sha,
    blockers: [{ criterion: 'Malformed managed table', owner: config.bodyWriter, next: 'Use guarded prose cleanup with the current body hash, then retry pr-check' }] }; }
  const initialCi = observeCi(config, observed, completedJobs, observations);
  const initial = prStatus(config, observed, initialCi);
  const priorCurrent = section !== null && beforeBody.slice(section.start, section.end) === readinessMarkdown(initial);

  const context = publishCheckedCandidate(config, number, completedJobs, observed, observations);
  return finalizeCheck(config, observed, priorCurrent, context, blockers, observations);
}

function publishCheckedCandidate(config: ReadinessConfig, number: number, completedJobs: NonNullable<Parameters<typeof ciSnapshot>[2]>, observed: PrObservation, observations?: PublicationObservations) {
  const publication = publishWithJobs(config, number, completedJobs, observed.pull.head.sha, undefined, observations, undefined, observed);
  const after = publication[readbackFacts];
  if (observations) observations.candidate = after;
  const nativeCi = observeCi(config, after, completedJobs, observations);
  const ci = nativeCi ? ciNext(nativeCi, after.pull.head.ref ?? '', String(number)) : null;
  const current = prStatus(config, after, nativeCi);

  return { publication, after, nativeCi, ci, current };
}

function finalizeCheck(config: ReadinessConfig, observed: PrObservation, priorCurrent: boolean, context: ReturnType<typeof publishCheckedCandidate>, blockers: { criterion: string; owner: string; next: string }[], observations?: PublicationObservations) {
  const { publication, after, nativeCi, ci, current } = context;
  const afterBody = after.pull.body!;
  const finalSection = markdownSource.managedSection(afterBody, start, end);
  const tableCurrent = finalSection !== null && after.pull.head.sha === observed.pull.head.sha && afterBody.slice(finalSection.start, finalSection.end) === readinessMarkdown(current);
  blockers.push(...current.blockers);
  const criteriaReady = blockers.length === 0 && tableCurrent;
  if (!priorCurrent || publication.changed) blockers.push({ criterion: 'Incoming required table was missing/stale; truthful table now published', owner: config.bodyWriter, next: 'Retry pr-check against the same current candidate' });
  if (!tableCurrent) blockers.push({ criterion: 'Facts changed after publication', owner: config.bodyWriter, next: 'Reconcile once more on the current event' });

  const ciBrief = checkedCiBrief(nativeCi, ci, current, observations);
  return { stateLabel: current.stateLabel, ciBrief, ready: blockers.length === 0, complete: blockers.length === 0, criteriaReady, published: tableCurrent, changed: publication.changed, head: current.head, nativeCi, ci, blockers, [readbackFacts]: after };
  
}

function checkedCiBrief(nativeCi: ReturnType<typeof observeCi>, ci: ReturnType<typeof ciNext> | null, current: ReturnType<typeof prStatus>, observations?: PublicationObservations) {
  const ciBrief = nativeCi ? observations?.briefs.get(current.head) ?? ciActionableBrief(nativeCi, ci!) : null;
  if (ciBrief) observations?.briefs.set(current.head, ciBrief);

  return ciBrief;
}

/** Re-render after the canonical receipt changes, retaining the verified PR readback. */
export function confirmPrCheck(config: ReadinessConfig, number: number, checked: ReturnType<typeof prCheck>, metadata?: PrObservation['metadata']) {
  if (!checked[readbackFacts]) return checked;
  const facts = { ...checked[readbackFacts], metadata: metadata === undefined ? checked[readbackFacts].metadata : metadata };
  const current = prStatus(config, facts, checked.nativeCi);
  const body = replaceReadiness(facts.pull.body!, readinessMarkdown(current));
  if (body !== facts.pull.body) {
    github(`repos/${config.repository}/pulls/${number}`, { body });
    if (!samePull(observePull(config, number), { ...facts.pull, body })) throw new Error('Confirmed candidate changed');
  }
  const blockers = current.blockers;
  return { ...checked, stateLabel: current.stateLabel, ready: blockers.length === 0, complete: blockers.length === 0, criteriaReady: blockers.length === 0,
    changed: checked.changed || body !== facts.pull.body, blockers, [readbackFacts]: { ...facts, pull: { ...facts.pull, body } } };
}

type PublishedCheck = ReturnType<typeof finalizeCheck>;
type CommonCheckFields = 'ready' | 'complete' | 'published' | 'changed' | 'criteriaReady' | 'head' | 'blockers';
/** Early refusals expose the same optional result fields as the original union. */
type RefusedCheck = Pick<PublishedCheck, CommonCheckFields>
  & { [K in Exclude<keyof PublishedCheck, CommonCheckFields>]?: undefined };
