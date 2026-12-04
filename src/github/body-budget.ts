import { VerbRefusal } from '../model/verb-refusal.js';

const githubBodyByteLimit = 65536;

/** A final boundary also rejects oversized unmanaged bodies before transport. */
export function assertBodyBudget(body: string) {
  const bytes = Buffer.byteLength(body, 'utf8');
  if (bytes > githubBodyByteLimit) throw new VerbRefusal('Body exceeds 65536-byte cap; reduce unreferenced content before retry');
}
