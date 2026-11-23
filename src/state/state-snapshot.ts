import { persistedLimits } from '../config/state/state-schema.js';
import { sha256DigestSchema } from '../model/sha256-digest.js';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { coreStateSchema } from '../config/state/state-schema.js';
import { safePath } from '../config/state/state-path.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { directoryInventory, type OwnedArea } from './directory-health.js';

const manifestSchema = z.strictObject({ schemaVersion: z.literal(1), installation: z.uuid(), selection: z.enum(['all', 'bindings', 'handovers']),
  files: z.array(z.strictObject({ path: z.string().min(1), digest: sha256DigestSchema })).max(persistedLimits.snapshotFileLimit) });
function digest(path: string) { return createHash('sha256').update(readFileSync(safePath(path))).digest('hex'); }

/** The final manifest proves the bounded snapshot copy completed before destructive reset. */
export function finishSnapshot(config: FactoryConfig, directory: string, files: string[], selection: string, installation: string) {
  const manifest = manifestSchema.parse({ schemaVersion: 1, installation, selection, files: files.map(path => ({ path, digest: digest(join(directory, path)) })) });
  const content = JSON.stringify(manifest) + '\n';
  if (Buffer.byteLength(content) > config.state.maxAreaBytes) throw new VerbRefusal('Snapshot manifest exceeds configured byte budget; original data preserved');
  const temporary = safePath(join(directory, 'snapshot.pending.json'));
  try {
    writeFileSync(temporary, content, { flag: 'w', mode: 0o600 });
    renameSync(temporary, safePath(join(directory, 'snapshot.json')));
  } finally { rmSync(temporary, { force: true }); }
}

export function verifiedSnapshot(config: FactoryConfig, directory: string, areas: OwnedArea[] = []) {
  const inventory = directoryInventory(config, directory, areas, Date.now(), true);
  if (inventory.violations.length) throw new VerbRefusal('Snapshot inventory invalid or unknown; preserve originals and reconcile before restore');
  const path = safePath(join(directory, 'snapshot.json'));
  if (lstatSync(path).size > config.state.maxAreaBytes) throw new VerbRefusal('Snapshot manifest exceeds byte budget');
  const manifest = manifestSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const expected = inventory.files.filter(file => file.path !== 'snapshot.json').map(file => file.path).sort();
  if (JSON.stringify(manifest.files.map(file => file.path).sort()) !== JSON.stringify(expected)) throw new VerbRefusal('Incomplete or foreign snapshot inventory');
  for (const file of manifest.files) if (digest(join(directory, file.path)) !== file.digest) throw new VerbRefusal('Snapshot digest mismatch; originals preserved');
  const state = coreStateSchema.parse(JSON.parse(readFileSync(safePath(join(directory, 'state.json')), 'utf8')));
  if (Object.keys(state.handovers).length > config.state.maxHandovers) throw new VerbRefusal('Snapshot handovers exceed configured record budget; raise desired limit or explicitly reconcile sources before restoring');
  if (state.installation.id !== manifest.installation) throw new VerbRefusal('Snapshot installation identity mismatch');
  return { state, manifest };
}
