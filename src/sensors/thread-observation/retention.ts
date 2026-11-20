import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, existsSync, writeFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { FactoryConfig } from '../../config/config.js';
import { coreStore } from '../../config/state/core-store.js';
import { safePath } from '../../config/state/state-path.js';
import { directoryInventory, type OwnedArea } from '../../state/directory-health.js';
import { VerbRefusal } from '../../model/verb-refusal.js';
import type { sense } from '../sense.js';

const factsSchema = z.json();
const record = z.strictObject({ version: z.literal(1), installation: z.string().uuid(), project: z.string(),
  expiresAt: z.number().finite(), subjects: z.record(z.string(), z.object({ at: z.number().finite(), facts: factsSchema })) });

export function threadObservationAreas(): OwnedArea[] {
  return [{ name: 'thread-observation', validate: input => record.safeParse(input).success,
    disposable: (input, now) => record.parse(input).expiresAt <= now }];
}

function nextRecord(config: FactoryConfig, path: string, installation: string, incoming: Array<{ key: string }>, at: number) {
  const old = existsSync(path) ? record.parse(JSON.parse(readFileSync(path, 'utf8'))) : null;
  if (old && (old.installation !== installation || old.project !== config.id)) throw new VerbRefusal('Observation installation mismatch; preserve original');
  const freshMs = config.sensors?.['thread-observation']?.threadObservation?.freshnessMs ?? 0;
  const subjects = Object.fromEntries(Object.entries(old?.subjects ?? {}).filter(([, item]) => at - item.at <= freshMs));
  for (const subject of incoming) subjects[subject.key] = { at, facts: factsSchema.parse(JSON.parse(JSON.stringify(subject))) };
  return record.parse({ version: 1, installation, project: config.id, expiresAt: at + freshMs, subjects });
}

function saveRecord(config: FactoryConfig, root: string, path: string, value: z.infer<typeof record>) {
  const content = JSON.stringify(value);
  const inventory = directoryInventory(config, root, threadObservationAreas());
  const bytes = Buffer.byteLength(content), previousBytes = existsSync(path) ? statSync(path).size : 0;
  const directory = safePath(join(root, 'thread-observation'));
  const neededEntries = (existsSync(directory) ? 0 : 1) + (existsSync(path) ? 0 : 1);
  const areaBytes = (inventory.bytes['thread-observation'] ?? 0) - previousBytes + bytes;
  if (!inventory.complete || inventory.entries + neededEntries > config.state.maxFiles
    || Object.keys(value.subjects).length > config.state.maxFiles || areaBytes > config.state.maxAreaBytes
    || inventory.totalBytes - previousBytes + bytes > config.state.maxBytes) throw new VerbRefusal('Observation managed-state budget exceeded; prior record preserved');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = safePath(join(directory, `${randomUUID()}.next.json`));
  try {
    writeFileSync(temporary, content, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, path);
  } finally { rmSync(temporary, { force: true }); }
  return path;
}

/** One latest record per resolved subject, under the existing core writer lock and budgets. */
export function retainThreadObservations(config: FactoryConfig, report: Awaited<ReturnType<typeof sense>>) {
  const sensor = report.sensors.find(item => item.id === 'thread-observation' && item.status === 'observed');
  if (!sensor || config.sensors?.['thread-observation']?.command) return;
  const data = sensor.data as unknown as { subjects?: Array<{ key: string }> };
  if (!data.subjects?.length) return;
  const at = Date.parse(report.observedAt);
  const store = coreStore(config);
  if (!store.read()) return;
  return store.update(state => {
    if (!state || state.lifecycle !== 'initialized' || state.stop?.active || state.recovery.hold) return;
    const path = safePath(join(store.directory, 'thread-observation', 'latest.json'));
    return saveRecord(config, store.directory, path, nextRecord(config, path, state.installation.id, data.subjects!, at));
  });
}
