import { createHash } from 'node:crypto';
import { z } from 'zod';
import { github, githubPages, type ReadinessConfig } from './pr-observation.js';

const reference = z.string().url();
const snapshot = z.object({ algorithm: z.literal('sha256'), hash: z.string().regex(/^[a-f0-9]{64}$/), snapshot: z.string() })
  .refine(value => createHash('sha256').update(value.snapshot).digest('hex') === value.hash, 'Invalid requirements snapshot hash');
const base = { schemaVersion: z.literal(1), requestId: z.string().min(1), owner: z.string().min(1), workCycle: z.number().int().positive() };
const related = { ...base, assignmentRequestId: z.string().min(1) };
const next = { reason: z.string().min(1), next: z.string().min(1), trigger: z.string().min(1) };
const slice = z.object({ issue: z.number().int().positive(), phase: z.enum(['not-started', 'implementing', 'blocked', 'reported-complete']), ...next });
const recordSchema = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('assignment'), issue: reference, role: z.string().min(1), requirements: snapshot }),
  z.object({ ...related, kind: z.literal('requirements-reconcile'), requirements: snapshot }),
  z.object({ ...related, kind: z.literal('binding-receipt'), threadId: z.string().min(1), link: z.string().startsWith('t3-thread://') }),
  z.object({ ...related, kind: z.literal('worker-progress'), revision: z.string().regex(/^[a-f0-9]{40}$/), ...next,
    evidence: z.array(reference), slices: z.array(slice).max(5).refine(values => new Set(values.map(v => v.issue)).size === values.length, 'Duplicate progress slice') }),
]);
const commentSchema = z.object({ id: z.number(), body: z.string(), html_url: reference,
  created_at: z.iso.datetime(), user: z.object({ login: z.string() }) });
const issueSchema = z.object({ number: z.number().int().positive(), title: z.string(), body: z.string().nullable(),
  html_url: reference, updated_at: z.iso.datetime(), state: z.enum(['open', 'closed']), labels: z.array(z.object({ name: z.string() })) });

/** Snapshot current canonical MAIN requirements, excluding the projected header. */
export function issueRequirements(body: string): string {
  const index = body.indexOf('## Outcome and problem');
  if (index === -1) throw new Error('Issue lacks canonical Outcome and problem requirements; unknown');
  return body.slice(index);
}

/** Read bounded, authored source records. Generated headers/labels are never assignment evidence. */
export function observeTask(config: ReadinessConfig, number: number) {
  const endpoint = `repos/${config.repository}/issues/${number}`;
  const issue = issueSchema.parse(github(endpoint));
  if (issue.number !== number) throw new Error('GitHub returned a different issue');
  const comments = githubPages(`${endpoint}/comments`, commentSchema);
  const records: { record: z.infer<typeof recordSchema>; url: string; timestamp: string; id: number }[] = [];
  for (const comment of comments) {
    if (comment.user.login !== config.bodyWriter) continue;
    const marker = /<!-- project-24-7:(assignment|requirements-reconcile|binding-receipt|worker-progress):v1 -->/g;
    const matches = [...comment.body.matchAll(marker)];
    if (matches.length === 0) continue;
    const json = comment.body.match(/```json\n([\s\S]*?)\n```/);
    if (matches.length !== 1 || !json) throw new Error(`Malformed canonical record ${comment.html_url}; unknown`);
    const record = recordSchema.parse(JSON.parse(json[1]));
    if (record.kind !== matches[0][1]) throw new Error(`Canonical marker/kind mismatch ${comment.html_url}`);
    records.push({ record, url: comment.html_url, timestamp: comment.created_at, id: comment.id });
  }
  records.sort((a, b) => a.id - b.id);
  return { issue, records };
}
export type TaskObservation = ReturnType<typeof observeTask>;
