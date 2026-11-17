import { threadObservationAreas } from '../sensors/thread-observation/retention.js';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { FactoryConfig } from '../config/config.js';
import { coreStore } from '../config/state/core-store.js';
import { safePath } from '../config/state/state-path.js';
import { directoryHealth } from '../state/directory-health.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { findingAreas } from './local-areas.js';
import { localFindingSchema, localObservationSchema, type LocalFinding, type LocalObservation } from './local-records.js';

type Entity = LocalFinding | LocalObservation;

/** The shared core owns placement, admission and serialization; entities remain in owned areas. */
export function localRecords(config: FactoryConfig, health = directoryHealth(config, [...findingAreas(), ...threadObservationAreas()])) {
  const violations = health.violations.filter(message => message !== 'Writer active or unknown');
  if (!health.initialized || violations.length) throw new VerbRefusal(`Local findings unknown: ${violations.join('; ') || 'installation not initialized'}`);
  const state = coreStore(config).read();
  if (!state || state.lifecycle !== 'initialized' || [state.maintenance, state.relocation, state.restoration].some(Boolean)) throw new VerbRefusal('Local findings unknown: installation state changed or maintenance pending; finish the recorded operation before querying entities');
  const findings: LocalFinding[] = [], observations: LocalObservation[] = [];
  for (const file of health.files.filter(file => ['findings', 'observations'].includes(file.kind))) {
    const input: unknown = JSON.parse(readFileSync(safePath(join(health.directory, file.path)), 'utf8'));
    const record = file.kind === 'findings' ? localFindingSchema.parse(input) : localObservationSchema.parse(input);
    if (file.path !== `${file.kind}/${record.id}.json`) throw new VerbRefusal('Local entity filename must match its stable ID; preserve and reconcile records');
    if (record.kind === 'finding') findings.push(record);
    else observations.push(record);
  }
  if (observations.some(record => record.findings.some(id => !findings.some(finding => finding.id === id)))) throw new VerbRefusal('Observation links an unknown finding; preserve and reconcile records');
  return { findings, observations, health };
}

/** One entity is one atomic write; no second journal, registry or mutable relationship index. */
export function writeLocalRecord(config: FactoryConfig, change: (records: ReturnType<typeof localRecords>) => Entity) {
  const store = coreStore(config);
  return store.update(state => {
    if (!state || state.lifecycle !== 'initialized') throw new VerbRefusal('Local findings unknown: managed installation missing or uninitialized');
    const records = localRecords(config), incoming = change(records);
    const record = incoming.kind === 'finding' ? localFindingSchema.parse(incoming) : localObservationSchema.parse(incoming);
    const area = record.kind === 'finding' ? 'findings' : 'observations';
    const directory = safePath(join(store.directory, area)), path = safePath(join(directory, `${record.id}.json`));
    if (record.kind === 'observation' && record.findings.some(id => !records.findings.some(finding => finding.id === id))) throw new VerbRefusal('Unknown linked finding');
    const content = JSON.stringify(record) + '\n', bytes = Buffer.byteLength(content);
    const previousBytes = records.health.files.find(file => file.path === `${area}/${record.id}.json`)?.bytes ?? 0;
    if (records.health.totalBytes - previousBytes + bytes > config.state.maxBytes ||
        (records.health.bytes[area] ?? 0) - previousBytes + bytes > config.state.maxAreaBytes) throw new VerbRefusal('Local entity byte budget exceeded; preserve history and reconcile limits');
    // Reserve the area directory and temporary file in the shared entry budget before writing.
    if (records.health.entries + (records.health.files.some(file => file.area === area) ? 0 : 1) + 1 > config.state.maxFiles) throw new VerbRefusal('Local entity entry budget exceeded');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = safePath(join(directory, `${record.id}.${randomUUID()}.tmp`));
    try {
      writeFileSync(temporary, content, { flag: 'wx', mode: 0o600 });
      renameSync(temporary, path);
    } finally { rmSync(temporary, { force: true }); }
    return record;
  });
}
