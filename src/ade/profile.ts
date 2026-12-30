import { isDeepStrictEqual } from 'node:util';

export type Verdict = 'verified' | 'missing' | 'ambiguous' | 'unknown' | 'unsupported' | 'mismatch';
export type Evidence = { field: string; verdict: Verdict; source: string; next?: string };
type Target = { ade: 't3' | 'orca'; environment: string };
type Account = Target & { instanceId: string; driver: string; quotaProduct?: string };
type Instance = Account & { aliases: readonly string[]; auth: Evidence };
type Resolution =
  | { verdict: 'verified'; account: Account; auth: Evidence }
  | { verdict: 'missing' | 'ambiguous' | 'unknown' | 'mismatch'; candidates: string[]; next: string };

type Selection = { selector: string; model: string; effort?: string; options?: Record<string, unknown> };
type ProfileTarget = Target & { role: string; placement: 'standalone' | 'delegate'; pinned?: string };
type Inventory = { complete: boolean; instances: readonly Instance[] };

export function resolveProfile(target: ProfileTarget, selector: string, inventory: Inventory): Resolution {
  const scoped = inventory.instances.filter(instance => instance.ade === target.ade && instance.environment === target.environment);
  const exact = scoped.filter(instance => instance.instanceId === selector);
  const matches = exact.length ? exact : scoped.filter(instance => instance.aliases.includes(selector));
  const candidates = [...new Set(matches.map(instance => instance.instanceId))].sort();
  if (candidates.length > 1) return { verdict: 'ambiguous', candidates, next: 'Select an exact instance ID in the target environment.' };
  if (!exact.length && !inventory.complete) {
    return { verdict: 'unknown', candidates, next: 'Inspect the target inventory or supply an observed exact instance ID.' };
  }
  if (target.pinned && candidates.length && !candidates.includes(target.pinned)) {
    return { verdict: 'mismatch', candidates, next: 'Reconcile the existing instance binding before selecting another account.' };
  }
  const [first, ...duplicates] = matches;
  if (!first) return { verdict: 'missing', candidates, next: 'Inspect the selected environment for the configured account.' };
  if (duplicates.some(instance => !isDeepStrictEqual(instance, first))) {
    return { verdict: 'unknown', candidates, next: 'Reconcile conflicting inventory readings for the exact instance.' };
  }
  const { ade, environment, instanceId, driver, quotaProduct, auth } = first;
  const account = { ade, environment, instanceId, driver, ...(quotaProduct !== undefined && { quotaProduct }) };
  return { verdict: 'verified', account, auth };
}

type Setting = { id: string; value: unknown };
type Capabilities = {
  /** The adapter selects the mappings for the exact requested model. */
  effort?: { id: string; values?: readonly string[] };
  options?: Readonly<Record<string, readonly unknown[]>>;
  rawOptions: boolean;
};

type Encoded = { settings: Setting[]; problems: Evidence[] };
const settingNext = 'Inspect the supported settings for the selected model and reconcile the profile.';
const readNext = 'Inspect the effective profile for the same target before applying the affected action.';

function optionValues(capabilities: Capabilities, id: string) {
  const mapping = capabilities.effort;
  if (mapping?.id === id && mapping.values) return mapping.values;
  return capabilities.options && Object.hasOwn(capabilities.options, id) ? capabilities.options[id] : undefined;
}

export function encodeSettings(selection: Selection, capabilities: Capabilities, source: string): Encoded {
  const settings = new Map<string, unknown>();
  const problems: Evidence[] = [];
  for (const [id, value] of Object.entries(selection.options ?? {})) {
    const supported = optionValues(capabilities, id);
    if (supported ? !supported.some(item => isDeepStrictEqual(item, value)) : !capabilities.rawOptions) {
      problems.push({ field: id, verdict: 'unsupported', source, next: settingNext });
    } else settings.set(id, value);
  }
  const { effort } = selection;
  if (effort !== undefined) {
    const mapping = capabilities.effort;
    if (!mapping || (mapping.values && !mapping.values.includes(effort))) {
      problems.push({ field: 'effort', verdict: 'unsupported', source, next: settingNext });
    } else if (settings.has(mapping.id) && !isDeepStrictEqual(settings.get(mapping.id), effort)) {
      problems.push({ field: 'effort', verdict: 'mismatch', source, next: 'Reconcile the semantic effort and raw option declarations.' });
    } else settings.set(mapping.id, effort);
  }
  return { settings: [...settings].map(([id, value]) => ({ id, value })), problems };
}

export function compareField(field: string, expected: unknown, observed: unknown, source: string): Evidence {
  if (observed === undefined) return { field, verdict: 'unknown', source, next: readNext };
  if (!isDeepStrictEqual(expected, observed)) return { field, verdict: 'mismatch', source, next: readNext };
  return { field, verdict: 'verified', source };
}

export function compareSettings(expected: Encoded, observed: readonly Setting[] | undefined, source: string): Evidence[] {
  return [...expected.problems, ...expected.settings.map(({ id, value }) => {
    const readings = observed?.filter(setting => setting.id === id) ?? [];
    const first = readings[0]?.value;
    if (readings.some(setting => !isDeepStrictEqual(setting.value, first))) {
      return { field: id, verdict: 'unknown' as const, source, next: 'Reconcile contradictory readings for this setting on the same target.' };
    }
    return compareField(id, value, first, source);
  })];
}
