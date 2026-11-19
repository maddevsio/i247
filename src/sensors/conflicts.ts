import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { rendererCopy } from '../locales/renderer-copy.js';
import { conflictHotspots } from '../quality/conflict-hotspots.js';

export const conflictsSensor = {
  schema: z.object({
    since: z.string().regex(/^[1-9][0-9]*d$/),
    files: z.array(z.object({ file: z.string(), count: z.number() })),
    topN: z.number().int().positive().optional(),
  }),
  read(config: FactoryConfig) {
    const { historyDays = 1, topN } = config.sensors?.conflicts ?? {};
    const result = conflictHotspots(`${historyDays}d`, config.root);
    if (topN === undefined) return result;
    return { ...result, topN };
  },
};

export function presentConflicts(raw: unknown) {
  const result = conflictsSensor.schema.safeParse(raw);
  if (!result.success) return;
  const { files, topN } = result.data;
  return topN === undefined ? result.data : { ...result.data, files: files.slice(0, topN) };
}

export function conflictsBrief(raw: unknown, language: string) {
  const presentation = presentConflicts(raw);
  if (!presentation) return;
  const { since, files, topN } = presentation;
  const days = Number(since.slice(0, -1));
  const copy = rendererCopy(language).conflicts;
  const top = topN === undefined ? '' : ` · ${copy.top(topN)}`;
  const ranked = files.map(({ file, count }) => `${file} — ${count}`).join(', ');
  return `${copy.window(days)}${top}: ${ranked || copy.none}`;
}
