import { VerbRefusal } from '../model/verb-refusal.js';

/** Check identity separately from validating the response's reusable shape. */
export function requireGithubIdentity(field: string, actual: string | number, expected: string | number) {
  if (actual !== expected) throw new VerbRefusal(`GitHub response identity mismatch: ${field} must match ${expected}`);
}
