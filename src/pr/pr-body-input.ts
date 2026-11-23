import { abbreviateCommitSha } from '../model/git-identity.js';
import { markdownLines } from '../cli/markdown-source.js';
import { english } from '../config/task-headings.js';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';

const evidenceLinksPerCriterion = 10;
const remainingTextLimit = 200;
const criteriaPerPullRequest = 30;

export const acEvidence = z.array(z.strictObject({
  id: z.string().regex(/^AC-\d+$/), status: z.enum(['verified', 'in-progress', 'failed']),
  evidence: z.array(z.url().startsWith('https://github.com/')).max(evidenceLinksPerCriterion),
  remaining: z.string().max(remainingTextLimit),
})).max(criteriaPerPullRequest).refine(rows => new Set(rows.map(row => row.id)).size === rows.length, 'Duplicate AC evidence')
  .refine(rows => rows.every(row => row.status !== 'verified' || row.evidence.length > 0), 'Verified AC requires evidence');

export function acceptanceCriteria(snapshot: string, sections = english.sections): string[] {
  const lines = markdownLines(snapshot);
  const heading = lines.findIndex(item => !item.code && item.line.trimEnd() === `## ${sections[3]}`);
  if (heading < 0) return [];
  const tail = lines.slice(heading + 1);
  const end = tail.findIndex(item => !item.code && /^## /.test(item.line));
  return (end < 0 ? tail : tail.slice(0, end)).flatMap(item => item.code ? [] : [...item.line.matchAll(/^\s*- \[[ xX]\]\s*\*\*(AC-\d+)\*\*/g)].map(match => match[1]));
}

export function conciseProse(value: string, limit: number, label: string): string {
  value = value.trim();
  if (value.length > limit) throw new VerbRefusal(`${label} limit is ${limit} characters; received ${value.length}; next: shorten ${label} to the limit and link longer evidence in an issue comment`);
  if (/#{1,6}(?:\s|$)|<!--|(?:^|\n)[ \t]*(?:=+|-+)[ \t]*(?:\n|$)/.test(value)) throw new VerbRefusal(`${label} must be plain prose without headings or HTML comments`);
  return value.replace(/\b[a-f0-9]{40}\b/g, abbreviateCommitSha);
}
