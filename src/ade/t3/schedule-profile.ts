import { z } from 'zod';
import { compareField, compareSettings, type Evidence } from '../profile.js';
import type { t3Profile } from './profile-settings.js';

const id = z.string().min(1);
const value = z.union([z.string(), z.boolean()]);
const setting = z.object({ id, value });
const optionId = z.object({ id: z.string() });
const settings = z.union([z.array(z.unknown()), z.record(id, z.unknown()).transform(row =>
  Object.entries(row).map(([id, value]) => ({ id, value })))]);
const source = 'T3 bound thread model selection';

type ObservedSelection = { model?: string; instanceId?: unknown; options?: unknown };
type Profile = ReturnType<typeof t3Profile>;

function observedOptions(options: unknown) {
  const rows = settings.safeParse(options === undefined ? [] : options).data;
  const entries = [];
  const malformedIds = new Set<string>();
  let malformed = !rows;
  for (const row of rows ?? []) {
    const entry = setting.safeParse(row);
    if (entry.success) entries.push(entry.data);
    else {
      malformed = true;
      const id = optionId.safeParse(row).data?.id;
      if (id) malformedIds.add(id);
    }
  }
  return { entries, malformed, malformedIds };
}

function unrelatedConflicts(entries: ReturnType<typeof observedOptions>['entries'], encoded: NonNullable<Profile['settings']>): Evidence[] {
  const seen = new Map<string, string | boolean>();
  const conflicts = new Set<string>();
  for (const { id, value } of entries) {
    const previous = seen.get(id);
    if (previous !== undefined && previous !== value) conflicts.add(id);
    seen.set(id, value);
  }
  return [...conflicts].filter(field => !encoded.some(setting => setting.id === field)).map(field => ({
    field, verdict: 'unknown', source, next: 'Reconcile contradictory readings for this setting on the same target.',
  }));
}

function compareSelection(expected: NonNullable<Profile['selection']>, encoded: NonNullable<Profile['settings']>, observed: ObservedSelection) {
  const identity = [
    compareField('instanceId', expected.instanceId, id.safeParse(observed.instanceId).data, source),
    compareField('model', expected.model, observed.model, source),
  ];
  const { entries, malformed, malformedIds } = observedOptions(observed.options);
  const observations = entries.filter(entry => !malformedIds.has(entry.id));
  const evidence = [...identity, ...compareSettings({ problems: [], settings: encoded }, observations, source), ...unrelatedConflicts(entries, encoded)];
  return { evidence, entries, malformed };
}

export async function scheduleProfile(profile: Profile, observed: ObservedSelection, readback: () => Promise<ObservedSelection | undefined>) {
  if (profile.problems.length || !profile.selection || !profile.settings) return profile.problems;
  const initial = compareSelection(profile.selection, profile.settings, observed);
  const problems = initial.evidence.filter(field => field.verdict !== 'verified');
  if (initial.malformed || !problems.length || problems.some(field => field.verdict !== 'unknown' ||
    ['instanceId', 'model'].includes(field.field) || initial.entries.some(option => option.id === field.field))) return initial.evidence;
  const effective = await readback();
  return effective ? compareSelection(profile.selection, profile.settings, effective).evidence : initial.evidence;
}
