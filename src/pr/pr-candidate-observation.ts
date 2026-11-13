import type { Actor } from '../config/authorization.js';
import { observePr, verifyBodyWriter, type PrObservation, type ReadinessConfig } from './pr-observation.js';
import type { PublicationObservations } from './pr-publication-types.js';
import { admitPublicationWriter, retirePublications } from '../publication/publication-state.js';

export function observePublication(config: ReadinessConfig, number: number, actor?: Actor, observed?: PrObservation) {
  if (actor) admitPublicationWriter(config, actor);
  if (!observed) retirePublications(config, config.issue, true);
  if (!observed) verifyBodyWriter(config);
  const first = observed ?? observePr(config, number);
  return first;
}

export function observeCheckedPr(config: ReadinessConfig, number: number, observations?: PublicationObservations, actor?: Actor) {

  if (actor) admitPublicationWriter(config, actor);

  if (!observations?.candidate) retirePublications(config, config.issue, true);

  if (!observations?.writerVerified) verifyBodyWriter(config);

  if (observations) observations.writerVerified = true;

  const observed = observations?.candidate?.pull.number === number ? observations.candidate : observePr(config, number);
  return observed;
}

