import { z } from 'zod';
import { VerbRefusal } from '../cli/verb-refusal.js';

export const acEvidence = z.array(z.strictObject({
  id: z.string().regex(/^AC-\d+$/), status: z.enum(['verified', 'in-progress', 'failed']),
  evidence: z.array(z.url().startsWith('https://github.com/')).max(10),
  remaining: z.string().max(200),
})).max(30).refine(rows => new Set(rows.map(row => row.id)).size === rows.length, 'Duplicate AC evidence')
  .refine(rows => rows.every(row => row.status !== 'verified' || row.evidence.length > 0), 'Verified AC requires evidence');

export function acceptanceCriteria(snapshot: string): string[] {
  const section = snapshot.split(/^## Acceptance criteria\s*$/m)[1] ?? '';
  return [...section.split(/^## /m)[0].matchAll(/^\s*- \[[ xX]\]\s*\*\*(AC-\d+)\*\*/gm)].map(match => match[1]);
}

export function conciseProse(value: string, limit: number, label: string): string {
  value = value.trim();
  if (value.length > limit) throw new VerbRefusal(`${label} limit is ${limit} characters; received ${value.length}; next: shorten ${label} to the limit and link longer evidence in an issue comment`);
  if (/#{1,6}(?:\s|$)|<!--|(?:^|\n)[ \t]*(?:=+|-+)[ \t]*(?:\n|$)/.test(value)) throw new VerbRefusal(`${label} must be plain prose without headings or HTML comments`);
  return value.replace(/\b[a-f0-9]{40}\b/g, sha => sha.slice(0, 7));
}
