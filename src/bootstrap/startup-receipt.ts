import { z } from 'zod';
import { missingStartupSections } from './startup-sections.js';

const receipt = z.object({ sectionsRead: z.array(z.string()) });
const legacyReceipt = z.object({ briefingRead: z.literal(true) });

/** Installed pre-v44 workflows can still provide the legacy receipt. */
export function confirmedStartupBriefing(result: unknown, step: string): boolean {
  const parsed = receipt.safeParse(result);
  if (!parsed.success) return legacyReceipt.safeParse(result).success;
  return missingStartupSections(parsed.data.sectionsRead, /^briefing-(review|acceptance)(-|$)/.test(step)).length === 0;
}
