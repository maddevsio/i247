import { prettyJson } from '../output/json.js';
import { readFileSync } from 'node:fs';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { localFindingActor } from './finding-authority.js';
import { changeLocalFinding, localInventory } from './local-service.js';
import { localFindingFields } from './local-input.js';

type Values = Record<string, string | boolean | undefined>;
const allowed = ['config', 'project', 'role', 'session', 'operation', 'entity', 'id', 'class', 'title', 'problem', 'input-file', 'text',
  'status', 'fixed-by', 'source', 'min-age-hours', 'stale-hours', 'recent-hours', 'observed-at', 'classification', 'finding-ids', 'next-verification', 'format', 'quiet'];

function validate(values: Values, positionals: string[]) {
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) ||
      ['config', 'project', 'role', 'session'].some(key => !values[key])) throw new VerbRefusal('finding requires config, project and trusted role/session; use finding --help');
  for (const [name, schema] of Object.entries(localFindingFields)) schema.parse(values[name]);
  if (values.text !== undefined && values['input-file'] !== undefined) throw new VerbRefusal('Supply either --text or --input-file');
  const operation = String(values.operation ?? 'create');
  const writing = !['list', 'show'].includes(operation);
  if (writing && values.entity === 'observation' && operation !== 'observe') throw new VerbRefusal('Use observe to record an observation');
  if (values.class !== undefined && !String(values.class).trim()) throw new VerbRefusal('Finding class must be nonempty');
  return { operation, writing };
}

function findingEvidence(values: Values) {
  const evidence = String(values.text ?? (values['input-file'] === undefined ? '' : readFileSync(String(values['input-file']), 'utf8'))).trim();
  if (!evidence) throw new VerbRefusal('Finding write requires evidence; supply --text or --input-file');
  return evidence;
}

function renderInventory(result: ReturnType<typeof localInventory>) {
  if (result.status === 'unknown') return `findings: unknown · ${result.reason}\n`;
  const counts = result.counts!;
  return [`findings: ${counts.total}; unresolved: ${counts.unresolved}; repeated: ${counts.repeated}; stale: ${counts.stale}`,
    `observations: ${result.observations.length}; recent: ${counts.recentObservations}; unknown time: ${counts.unknownObservationTimes}`,
    ...result.items.map(item => `${item.id} ${item.status} · ${item.class} · ${item.title} · occurrences: ${item.occurrences}${item.stale ? ' · stale' : ''}`),
    ...result.observations.map(item => `${item.id} ${item.classification} · ${item.observedAt ?? 'time unknown'} · ${item.text}`), ''].join('\n');
}

/** All recurring registry operations use local canonical entities; GitHub references remain provenance. */
export function runFinding(values: Values, positionals: string[], write: (text: string) => void) {
  try {
    const { operation, writing } = validate(values, positionals);
    const config = localFindingActor(values, writing);
    if (writing && values.class !== undefined && !config.findingClasses.includes(String(values.class))) throw new VerbRefusal('Invalid finding class');
    let result: unknown, rendered: string;
    if (writing) {
      requireReleasedWriter(config.githubReadiness?.testFixture === true, String(values.config));
      const record = changeLocalFinding(config, { ...values, operation }, findingEvidence(values), Date.now());
      result = record; rendered = `${record.kind} recorded ${record.id}\n`;
    } else {
      const inventory = localInventory(config, Date.now(), values);
      result = inventory; rendered = renderInventory(inventory);
      if (operation === 'show') {
        if (!values.id) throw new VerbRefusal('Finding show requires --id');
        if (inventory.status === 'unknown') throw new VerbRefusal(inventory.reason!);
        const record = [...inventory.items, ...inventory.observations].find(item => item.id === values.id);
        if (!record || values.entity && record.kind !== values.entity) throw new VerbRefusal('Unknown local entity ID');
        result = record; rendered = prettyJson(record) + '\n';
      }
    }
    write(values.format === 'json' ? JSON.stringify(result) + '\n' : rendered);
  } catch (error) { if (error instanceof VerbRefusal) throw error; throw new VerbRefusal(String(error)); }
}
