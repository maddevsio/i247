/** Platform cap is fixed; the operating target leaves room for later publications. */
export const githubBodyByteLimit = 65536;
export const defaultMetadataBudgetBytes = 60000;
export const maximumMetadataBudgetBytes = 61440;

import { VerbRefusal } from '../cli/verb-refusal.js';

/** A final boundary also rejects oversized unmanaged bodies before transport. */
export function assertBodyBudget(body: string, budget = defaultMetadataBudgetBytes) {
  if (Buffer.byteLength(body, 'utf8') > Math.min(budget, githubBodyByteLimit)) throw new VerbRefusal(`Body exceeds ${budget}-byte target within 65536-byte cap; reduce unreferenced content before retry`);
}
