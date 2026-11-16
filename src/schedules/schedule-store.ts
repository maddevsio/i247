import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';

const receipt = z.strictObject({ at: z.number(), data: z.string(), active: z.boolean(), failed: z.boolean(), known: z.record(z.string(), z.object({ at: z.number(), data: z.string() })).optional() });
const stateSchema = z.record(z.string(), receipt);
export type ScheduleState = z.infer<typeof stateSchema>;

export function scheduleStore(root: string, name: 'schedule' | 'notify' = 'schedule') {
  const directory = join(root, '.state');
  const path = join(directory, `${name}.json`);
  const lock = join(directory, `${name}.lock`);
  mkdirSync(directory, { recursive: true });
  return {
    lock() {
      try { mkdirSync(lock); }
      catch { throw new VerbRefusal(`Schedule overlap: inspect ${lock} and retry explicitly`); }
    },
    release() { rmdirSync(lock); },
    read(): ScheduleState { return existsSync(path) ? stateSchema.parse(JSON.parse(readFileSync(path, 'utf8'))) : {}; },
    save(state: ScheduleState) {
      writeFileSync(`${path}.tmp`, JSON.stringify(state) + '\n', { mode: 0o600 });
      renameSync(`${path}.tmp`, path);
    },
  };
}
