import { requireIgnoredStateDirectory, runtimeStatePath } from '../config/local-ignore.js';
import { githubNumberSchema } from '../model/github-number.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';

/** Append-only delivery evidence; a write failure never blocks the delivery itself. */
export const deliveryStepSchema = z.object({
  at: z.iso.datetime(),
  pr: githubNumberSchema,
  issue: githubNumberSchema,
  sha: z.string().min(1),
  step: z.string().min(1),
  members: z.array(z.int().positive()).optional(),
  run: z.int().positive().optional(),
  reason: z.string().optional(),
  attempt: z.uuid().optional(),
  base: commitShaSchema.optional(),
  tested: commitShaSchema.nullable().optional(),
  runAttempt: z.int().positive().optional(),
  mergeCommit: commitShaSchema.optional(),
  scope: z.enum(['single', 'batch']).optional(),
  ciApplicable: z.boolean().optional(),
});

export type DeliveryStep = z.infer<typeof deliveryStepSchema>;

export function deliveryLogPath(config: Pick<FactoryConfig, 'root'>) {

  return join(runtimeStatePath(config.root), 'logs', 'delivery.jsonl');
}

export function deliveryStep(config: Pick<FactoryConfig, 'root'>, fields: Omit<DeliveryStep, 'at'> & { at?: string }) {
  const path = deliveryLogPath(config);
  try {
    requireIgnoredStateDirectory(config.root, runtimeStatePath(config.root));
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify({ at: new Date().toISOString(), ...fields })}\n`);
  } catch { /* Observation is advisory; delivery state and GitHub evidence remain authoritative. */ }
}

export function startDeliveryAttempt(config: Pick<FactoryConfig, 'root'>, pr: number, issue: number, head: string, scope: 'single' | 'batch', at: string) {
  const attempt = randomUUID();
  deliveryStep(config, { pr, issue, sha: head, scope, attempt, step: 'start', at });
  return { head, attempt };
}

/** Malformed or foreign lines stay unread; the metrics use only valid measurements. */
export function deliverySteps(config: FactoryConfig) {
  let text: string;
  try { text = readFileSync(deliveryLogPath(config), 'utf8'); }
  catch { return []; }
  return text.split('\n').flatMap(line => {
    if (!line.trim()) return [];
    try {
      const parsed = deliveryStepSchema.safeParse(JSON.parse(line));
      return parsed.success ? [parsed.data] : [];
    } catch { return []; }
  });
}
