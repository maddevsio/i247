import { requireCooperativePr } from './cooperative-pr.js';
import { requireAppLinkedIssue } from './linked-issue.js';
import type { Actor } from '../config/authorization.js';
import { observePr, verifyBodyWriter, type PrObservation, type ReadinessConfig } from './observation.js';
import type { PublicationObservations } from './publication-types.js';
import { admitPublicationWriter, retirePublications } from '../publication/state.js';

export function observePublication(config: ReadinessConfig, number: number, actor?: Actor, observed?: PrObservation) {
  if (config.installation) requireCooperativePr(config.installation, number, config.issue);
  if (actor) admitPublicationWriter(config, actor);
  if (!observed) retirePublications(config, config.issue, true);
  if (!observed) verifyBodyWriter(config);
  const first = observed ?? observePr(config, number);
  requireAppLinkedIssue(config, first.pull.body);
  return first;
}

export function observeCheckedPr(config: ReadinessConfig, number: number, observations?: PublicationObservations, actor?: Actor) {

  if (config.installation) requireCooperativePr(config.installation, number, config.issue);
  if (actor) admitPublicationWriter(config, actor);

  if (!observations?.candidate) retirePublications(config, config.issue, true);

  if (!observations?.writerVerified) verifyBodyWriter(config);

  if (observations) observations.writerVerified = true;

  const observed = observations?.candidate?.pull.number === number ? observations.candidate : observePr(config, number);
  requireAppLinkedIssue(config, observed.pull.body);
  return observed;
}
