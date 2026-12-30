import { encodeSettings, type Evidence } from '../profile.js';
import type { FactoryConfig } from '../../config/config.js';
import { resolveT3Account, type T3Inventory } from './profile-catalog.js';

type ModelSelection = { instanceId: string; model: string; options: Record<string, unknown> };
type Profile = FactoryConfig['profiles'][string];
type Model = NonNullable<T3Inventory['providers'][number]['models']>[number];
type ProfileEvidence = { account: ReturnType<typeof resolveT3Account>; problems: Evidence[];
  settings?: ReturnType<typeof encodeSettings>['settings']; selection?: ModelSelection };
type LaunchProjection = { modelSelection?: ModelSelection; target?: {
  providerInstanceId: string; model: string; options: Record<string, unknown>;
} };

function modelSettings(profile: Profile, model: Model) {
  const source = 'T3 model option catalog';
  const descriptors = model.capabilities?.optionDescriptors;
  const requested = Object.keys(profile.options ?? {});
  if (profile.effort !== undefined) requested.push('effort');
  if (!descriptors) return { settings: [], problems: requested.length ? [{ field: 'options', verdict: 'unknown', source,
    next: `Inspect the complete option catalog for T3 model ${model.slug}.` } satisfies Evidence] : [] };
  const catalog = Object.fromEntries(descriptors.map(option => [
    option.id, option.type === 'boolean' ? [false, true] : option.options.map(choice => choice.id),
  ]));
  if (Object.keys(catalog).length !== descriptors.length) return { settings: [], problems: [{ field: 'options', verdict: 'unknown', source,
    next: `Reconcile duplicate option descriptors for T3 model ${model.slug}.` } satisfies Evidence] };
  const effortOptions = descriptors.filter(option => option.type === 'select' &&
    (option.role === 'reasoning' || (!option.role && ['reasoningEffort', 'effort'].includes(option.id))));
  const effort = effortOptions.length === 1 ? effortOptions[0] : undefined;
  const encoded = encodeSettings({ selector: profile.provider, ...profile }, {
    rawOptions: false, options: catalog, effort: effort && { id: effort.id, values: catalog[effort.id] as string[] },
  }, source);
  return { ...encoded, problems: encoded.problems.map(problem => {
    const id = problem.field === 'effort' && effort ? effort.id : problem.field;
    const choices = Object.hasOwn(catalog, id) ? catalog[id] : undefined;
    const next = choices ? `Select a supported value (${choices.join(', ')}) and reconcile the profile.` : problem.next;
    return { ...problem, ...(problem.verdict === 'unsupported' && { next }) };
  }) };
}

function modelEvidence(provider: Extract<ReturnType<typeof resolveT3Account>, { verdict: 'verified' }>['provider'], profile: Profile) {
  const models = provider.models?.filter(model => model.slug === profile.model) ?? [];
  if (models.length === 1) return { model: models[0] };
  const missing = !models.length && !!provider.models?.length && !provider.catalogDigest;
  const detail = missing ? 'Model missing from T3 catalog.' : 'T3 model catalog unavailable or incomplete.';
  return { problem: { field: 'model', verdict: missing ? 'missing' : 'unknown', source: 'T3 model catalog',
    next: `${detail} Inspect model ${profile.model} on T3 instance ${provider.instanceId}.` } satisfies Evidence };
}

export function t3Profile(config: FactoryConfig, role: string, profile: Profile, inventory: T3Inventory | undefined): ProfileEvidence {
  const account = resolveT3Account(inventory, config.t3?.environmentId, profile.provider, role, config.topology.actors[role].placement);
  if (account.verdict !== 'verified') return { account, problems: [{
    field: 'instanceId', verdict: account.verdict, source: 'T3 provider inventory',
    next: [account.next, account.candidates.length && `Observed IDs: ${account.candidates.join(', ')}.`].filter(Boolean).join(' '),
  }] satisfies Evidence[] };
  const { provider, access } = account;
  const model = modelEvidence(provider, profile);
  if (access.status !== 'authenticated') return { account, problems: [{ field: 'auth',
    verdict: access.status === 'unknown' ? 'unknown' : 'mismatch', source: access.reason,
    next: access.reason === 'account_signed_out' ? `Sign in to T3 instance ${provider.instanceId} and retry.`
      : `Inspect availability and authentication for T3 instance ${provider.instanceId}.`,
  }] satisfies Evidence[] };
  if (model.problem) return { account, problems: [model.problem] };
  const encoded = modelSettings(profile, model.model);
  return { account, ...encoded, selection: { instanceId: provider.instanceId, model: profile.model,
    options: Object.fromEntries(encoded.settings.map(setting => [setting.id, setting.value])) } };
}

export function t3LaunchProjection(selection: ModelSelection, placement: 'standalone' | 'delegate'): LaunchProjection {
  if (placement === 'standalone') return { modelSelection: selection };
  const { instanceId, model, options } = selection;
  return { target: { providerInstanceId: instanceId, model, options } };
}
