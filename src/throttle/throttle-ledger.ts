import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { writeThrottleRecord } from './throttle-store.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const ledgerSchema = z.object({
  assignments: z.array(z.object({ issue: z.number(), request: z.string(), assignment: z.string().nullable(), role: z.string().optional() })),
  ci: z.array(z.object({ pr: z.number(), sha: z.string(), run: z.number().nullable() })),
});
export type ThrottleLedger = z.infer<typeof ledgerSchema>;

export function readThrottleLedger(path: string): ThrottleLedger {
  try { return ledgerSchema.parse(JSON.parse(readFileSync(path, 'utf8'))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { assignments: [], ci: [] };
    throw new VerbRefusal('Throttle reservations invalid; reconcile before new admission');
  }
}

export function saveThrottleLedger(path: string, ledger: ThrottleLedger): void {
  writeThrottleRecord(path, ledger);
}
