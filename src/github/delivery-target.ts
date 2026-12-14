import { z } from 'zod';
import { commitShaSchema } from '../model/commit-sha.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const repositorySchema = z.object({ default_branch: z.string().min(1) });
const branchSchema = z.object({ commit: z.object({ sha: commitShaSchema }) });
type Read = (endpoint: string) => unknown;

export function namedDeliveryTarget(target?: string) {
  return target === ':default' ? undefined : target;
}

export function deliveryTargetRef(root: string, read: Read, target?: string, observedDefault?: string) {
  return namedDeliveryTarget(target) ?? observedDefault ?? repositorySchema.parse(read(root)).default_branch;
}

export function observeDeliveryTarget(root: string, read: Read, target?: string, expectedPrBase?: string) {
  const ref = deliveryTargetRef(root, read, target);
  let sha: string;
  try {
    sha = branchSchema.parse(read(`${root}/branches/${encodeURIComponent(ref)}`)).commit.sha;
  } catch (error) {
    if (!namedDeliveryTarget(target) || !/\(HTTP 404\)/i.test(String((error as { stderr?: unknown }).stderr ?? ''))) throw error;
    throw missingDeliveryTarget(root, read, ref);
  }
  if (expectedPrBase !== undefined) requireDeliveryTarget(ref, expectedPrBase);
  return { ref, sha };
}

function missingDeliveryTarget(root: string, read: Read, ref: string) {
  let proposal = '';
  try {
    const fallback = observeDeliveryTarget(root, read);
    proposal = `; propose creating it from ${fallback.ref} at ${fallback.sha} via approved setup`;
  } catch { /* The named branch is absent even if its proposed starting point is unknown. */ }
  return new VerbRefusal(`Delivery target branch ${ref} is missing${proposal}`);
}

export function requireDeliveryTarget(expected: string, actual?: string) {
  if (expected !== actual) throw new VerbRefusal(`Delivery target mismatch: expected ${expected}, actual ${actual ?? 'unknown'}`);
}

export function deliveryTargetGraphql(target?: string) {
  const branch = namedDeliveryTarget(target);
  return branch === undefined ? 'defaultBranchRef' : `defaultBranchRef:ref(qualifiedName:${JSON.stringify(`refs/heads/${branch}`)})`;
}

export function observedGraphqlTarget<T>(root: string, read: Read, base: T | null, target?: string): T {
  if (base !== null) return base;
  const branch = namedDeliveryTarget(target);
  if (branch === undefined) throw new VerbRefusal('GitHub default branch unavailable');
  throw missingDeliveryTarget(root, read, branch);
}
