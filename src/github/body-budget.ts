/** Platform cap is fixed; the operating target leaves room for later publications. */
export const githubBodyByteLimit = 65536;
export const defaultMetadataBudgetBytes = 60000;
export const maximumMetadataBudgetBytes = 61440;

import { VerbRefusal } from '../model/verb-refusal.js';

/** A final boundary also rejects oversized unmanaged bodies before transport. */
export function assertBodyBudget(body: string, budget = defaultMetadataBudgetBytes) {
  const bytes = Buffer.byteLength(body, 'utf8');
  if (bytes > githubBodyByteLimit) throw new VerbRefusal('Body exceeds 65536-byte cap; reduce unreferenced content before retry');
  if (bytes > budget) process.stderr.write(`notice: body exceeds ${budget}-byte target; publishing within 65536-byte cap\n`);
}
