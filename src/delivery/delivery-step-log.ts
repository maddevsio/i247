import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';

/** Append-only delivery evidence; a write failure never blocks the delivery itself. */
export const deliveryStepSchema = z.object({
  at: z.iso.datetime(),
  pr: z.number().int().positive(),
  issue: z.number().int().positive(),
  sha: z.string().min(1),
  step: z.string().min(1),
  members: z.array(z.number().int().positive()).optional(),
  run: z.number().int().positive().optional(),
  reason: z.string().optional(),
});

export type DeliveryStep = z.infer<typeof deliveryStepSchema>;

export function deliveryLogPath(config: Pick<FactoryConfig, 'projects'>, projectId: string) {
  return join(config.projects[projectId].root, '.state', 'logs', 'delivery.jsonl');
}

export function deliveryStep(config: Pick<FactoryConfig, 'projects'>, projectId: string, fields: Omit<DeliveryStep, 'at'>) {
  const path = deliveryLogPath(config, projectId);
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify({ at: new Date().toISOString(), ...fields })}\n`);
  } catch { /* Observation is advisory; delivery state and GitHub evidence remain authoritative. */ }
}

/** Malformed or foreign lines stay unread; the metrics use only valid measurements. */
export function deliverySteps(config: Pick<FactoryConfig, 'projects'>, projectId: string) {
  let text: string;
  try { text = readFileSync(deliveryLogPath(config, projectId), 'utf8'); }
  catch { return []; }
  return text.split('\n').flatMap(line => {
    if (!line.trim()) return [];
    try {
      const parsed = deliveryStepSchema.safeParse(JSON.parse(line));
      return parsed.success ? [parsed.data] : [];
    } catch { return []; }
  });
}
