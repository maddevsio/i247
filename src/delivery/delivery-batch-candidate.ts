import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { prepareMergeObject } from './merge-result.js';
import type { BatchCandidate, BatchMember, BatchPrefix } from './delivery-batch.js';

/** Retain the complete ordered composition before publishing its final object. */
export function composeBatch(base: string, members: BatchMember[], options: Parameters<typeof prepareMergeObject>[1], reject: (member: BatchMember, reason: string) => void,
  publish: (ref: string, candidate: BatchCandidate) => void) {
  z.string().regex(/^[a-f0-9]{40}$/).parse(base);
  const prefixes: BatchPrefix[] = [];
  let merge = base;
  for (const member of members) {
    let object: ReturnType<typeof prepareMergeObject>;
    try { object = prepareMergeObject({ pr: member.pr, head: member.head, base: merge }, options, prefixes.length > 0); }
    catch (error) {
      if (!(error instanceof VerbRefusal)) throw error;
      reject(member, error.message);
      continue;
    }
    prefixes.push({ ...member, base: merge, ...object });
    merge = object.merge;
  }
  const candidate = { base, merge, members: prefixes };
  if (prefixes.length) {
    const identity = createHash('sha256').update(JSON.stringify(candidate)).digest('hex');
    mkdirSync(options.directory, { recursive: true });
    writeFileSync(join(options.directory, `${identity}.batch`), JSON.stringify(candidate), { mode: 0o600, flush: true });
    publish(`refs/heads/i247-batch/${identity}`, candidate);
  }
  return candidate;
}
