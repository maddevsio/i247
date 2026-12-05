import { ciActionableBrief } from '../ci/ci-brief.js';
import { ciSnapshot } from '../ci/ci.js';
import type { PrObservation } from './pr-observation.js';



export const readbackFacts = Symbol('readback');



/** One command carries its verified candidate and canonical write readbacks between publications. */
export type PublicationObservations = {
  ci: Map<string, ReturnType<typeof ciSnapshot>>;
  briefs: Map<string, ReturnType<typeof ciActionableBrief>>;
  candidate?: PrObservation;
  writerVerified?: boolean;
  scopedDelivery?: boolean;
  deliveryTiming?: { head: string; attempt: string; greenAt?: string };
  beforeBatchMerge?: () => void;
  batchFreshness?: (head: string) => { base: string; merge: string; batch?: { candidate: string; run: string; position: number } };
  issue?: { number: number; body: string; html_url: string };
};
