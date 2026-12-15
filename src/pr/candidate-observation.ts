import { appLogin } from '../github/accounting.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { Actor } from '../config/authorization.js';
import { observePr, verifyBodyWriter, type PrObservation, type ReadinessConfig } from './observation.js';
import type { PublicationObservations } from './publication-types.js';
import { admitPublicationWriter, retirePublications } from '../publication/state.js';

export function observePublication(config: ReadinessConfig, number: number, actor?: Actor, observed?: PrObservation) {
  if (actor) admitPublicationWriter(config, actor);
  if (!observed) retirePublications(config, config.issue, true);
  if (!observed) verifyBodyWriter(config);
  const first = observed ?? observePr(config, number);
  requireLinkedIssue(config, first);
  return first;
}

export function observeCheckedPr(config: ReadinessConfig, number: number, observations?: PublicationObservations, actor?: Actor) {

  if (actor) admitPublicationWriter(config, actor);

  if (!observations?.candidate) retirePublications(config, config.issue, true);

  if (!observations?.writerVerified) verifyBodyWriter(config);

  if (observations) observations.writerVerified = true;

  const observed = observations?.candidate?.pull.number === number ? observations.candidate : observePr(config, number);
  requireLinkedIssue(config, observed);
  return observed;
}


function requireLinkedIssue(config: ReadinessConfig, observation: PrObservation) {
  const bot = appLogin();
  if (!bot && !config.installation?.githubIdentity) return;
  const issue = String(config.issue);
  const linked = new Set(Array.from((observation.pull.body ?? '').matchAll(/^Closes #(\d+)[ \t]*$/gm), match => match[1]));
  if (!bot && !linked.size) return;
  if (linked.size !== 1 || !linked.has(issue)) {
    throw new VerbRefusal(`Managed PR must identify exactly one owning issue with Closes #${issue}`);
  }
}
