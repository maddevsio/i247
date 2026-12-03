import type { BodyState } from '../publication/github-body.js';

/** Stage 5 can substitute storage here while preserving the canonical candidate identity. */
export function deliveryReceipt(state: Pick<BodyState, 'delivery'> | null) {
  return state?.delivery ?? null;
}
