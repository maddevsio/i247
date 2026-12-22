import { requireIgnoredStateDirectory, runtimeStatePath } from '../config/local-ignore.js';
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';

const signature = z.string().regex(/^[a-f0-9]{64}$/);
const adviceMemory = z.strictObject({ conditions: signature, response: signature.nullable(), responseConditions: signature.nullable(), deferred: z.boolean(),
  escalated: z.boolean(), emitted: z.enum(['initial', 'escalation', 'none']) });
const receipt = z.strictObject({ at: z.number(), data: z.string(), active: z.boolean(), failed: z.boolean(),
  // A matching authorization denial records false. An absent marker keeps the existing retry policy.
  dispatchUnconfirmed: z.boolean().optional(),
  orcaRecipient: z.string().min(1).optional(),
  orca: z.strictObject({ firedAt: z.number(), sessionId: z.string().min(1), requestId: z.string().min(1).optional(),
    turn: z.enum(['pending', 'succeeded', 'failed', 'unknown']) }).optional(),
  stalled: z.string().optional(), known: z.record(z.string(), z.object({ at: z.number(), data: z.string() })).optional(), teamAdvice: adviceMemory.optional() });
const stateSchema = z.record(z.string(), receipt);
export type ScheduleState = z.infer<typeof stateSchema>;

export function scheduleStore(root: string) {
  const directory = runtimeStatePath(root);
  const path = join(directory, 'schedule.json');
  const lock = join(directory, 'schedule.lock');
  const prepare = () => {
    requireIgnoredStateDirectory(root, directory);
    mkdirSync(directory, { recursive: true });
  };
  return {
    lock() {
      prepare();
      try { mkdirSync(lock); }
      catch { throw new VerbRefusal(`Schedule overlap: inspect ${lock} and retry explicitly`); }
    },
    release() { rmdirSync(lock); },
    read(): ScheduleState { return existsSync(path) ? stateSchema.parse(JSON.parse(readFileSync(path, 'utf8'))) : {}; },
    save(state: ScheduleState) {
      prepare();
      writeFileSync(`${path}.tmp`, JSON.stringify(state) + '\n', { mode: 0o600 });
      renameSync(`${path}.tmp`, path);
    },
  };
}
