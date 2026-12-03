import { lstatSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { coreStateSchema } from '../config/state/state-schema.js';
import { safePath } from '../config/state/state-path.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const observationSchema = coreStateSchema.pick({ guards: true }).extend({
  schemaVersion: z.literal(1), project: z.string().min(1), installation: z.uuid(),
  complete: z.literal(true), source: z.string().trim().min(1), observedAt: z.iso.datetime(),
});

/** Explicit current inventory is needed when the active core cannot provide writer evidence. */
export function readGuardEvidence(config: FactoryConfig, installation: string, source?: string) {
  if (!source) return undefined;
  const path = safePath(source), info = lstatSync(path);
  if (!info.isFile() || info.size > config.state.maxAreaBytes) throw new VerbRefusal('Guard observation must be a bounded regular JSON file');
  const record = observationSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  if (record.project !== config.id || record.installation !== installation) throw new VerbRefusal('Guard observation installation mismatch');
  if (Date.parse(record.observedAt) > Date.now() || Object.values(record.guards).some(guard => Date.parse(guard.observedAt) > Date.now())) throw new VerbRefusal('Guard observation cannot claim future process evidence');
  return record.guards;
}
