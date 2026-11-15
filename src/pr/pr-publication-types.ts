import type { BatchDelivery } from '../delivery/delivery-batch-freshness.js';
import { ciActionableBrief } from '../ci/ci-brief.js';
import { ciSnapshot } from '../ci/ci.js';
import type { PrObservation } from './pr-observation.js';



export const readbackFacts = Symbol('readback');



/** One command carries its verified candidate and canonical write readbacks between publications. */
export type PublicationObservations = {
  ci: Map<string, ReturnType<typeof ciSnapshot>>;
  briefs: Map<string, ReturnType<typeof ciActionableBrief>>;
  batch?: BatchDelivery;
  candidate?: PrObservation;
  writerVerified?: boolean;
  issue?: { number: number; body: string; html_url: string };
};
