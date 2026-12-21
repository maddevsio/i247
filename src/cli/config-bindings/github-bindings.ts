import { z } from 'zod';
import { configuredLabels } from '../../bootstrap/config-labels.js';
import { deliveryTargetGraphql, namedDeliveryTarget } from '../../github/delivery-target.js';
import { githubGraphqlRequest } from '../../github/graphql.js';
import { commitShaSchema } from '../../model/commit-sha.js';
import { githubPages } from '../../pr/observation.js';
import { taskFieldsDriver } from '../../task-fields/driver.js';
import type { Binding } from './bindings.js';
import type { FactoryConfig } from '../../config/config.js';

const branch = z.object({ name: z.string(), target: z.object({ oid: commitShaSchema }) });
const branchResult = z.object({ repository: z.object({
  defaultBranchRef: branch.nullable(), fallback: branch.nullable(),
}) });
const labelSchema = z.object({ name: z.string() });

export function githubBindings(config: FactoryConfig): Binding[] {
  const repository = config.githubReadiness?.repository;
  if (!repository) return [];
  return [branchBinding(repository, config.delivery.targetBranch),
    ...labelBindings(repository, config), ...priorityBindings(repository, config)];
}

function branchBinding(repository: string, configured: string | undefined): Binding {
  const value = configured ?? ':default';
  const named = namedDeliveryTarget(configured);
  const source = named ? 'configured' : 'github-default';
  const row = { kind: 'branch', path: 'delivery.targetBranch', value, source } as const;
  const [owner, name] = repository.split('/');
  try {
    const selection = deliveryTargetGraphql(configured);
    const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){
      ${selection}{name target{oid}} fallback:defaultBranchRef{name target{oid}}} rateLimit{cost}}`;
    const { defaultBranchRef, fallback } = branchResult.parse(githubGraphqlRequest(query, { owner, name })).repository;
    if (defaultBranchRef) return { ...row, status: 'confirmed', reason: 'branch_confirmed', resolvedBranch: defaultBranchRef.name };
    if (!named) return { ...row, status: 'missing', reason: 'first_commit_required' };
    const suggestedBase = fallback ? { branch: fallback.name, sha: fallback.target.oid } : undefined;
    return { ...row, status: 'missing', reason: 'branch_missing', resolvedBranch: named, suggestedBase };
  } catch {
    return { ...row, status: 'unknown', reason: 'github_unavailable' };
  }
}

function labelBindings(repository: string, config: FactoryConfig): Binding[] {
  const labels = [...configuredLabels(config)].map(([value, { path }]) => ({ kind: 'label', path, value, ...(value === 'needs-analysis' ? { source: 'built-in' } : {}) } as const));
  try {
    const names = new Set(githubPages(`repos/${repository}/labels`, labelSchema).map(label => label.name));
    return labels.map(row => names.has(row.value)
      ? { ...row, status: 'confirmed', reason: 'label_confirmed' }
      : { ...row, status: 'missing', reason: 'label_missing',
        ...(config.tasks.driver === 'labels' ? { required: false as const } : {}) });
  } catch {
    return labels.map(row => ({ ...row, status: 'unknown', reason: 'github_unavailable' }));
  }
}

function priorityBindings(repository: string, config: FactoryConfig): Binding[] {
  if (config.tasks.driver === 'labels') return [];
  const driver = taskFieldsDriver(config);
  let options;
  try { options = Object.values(driver.priorityOptions(config.priorities)); }
  catch {
    return [{ kind: 'priority', path: 'priorities', value: 'Priority', status: 'incompatible', reason: 'priority_mapping_invalid' }];
  }
  const rows = options.map((value, index) => ({ kind: 'priority', path: `priorities[${index}].option`, value } as const));
  try {
    const available = driver.catalog(repository).field.options.map(item => item.name);
    return rows.map(row => priorityBinding(row, available));
  } catch (error) {
    const missing = error instanceof Error && error.message.startsWith('Native single-select Priority field missing or ambiguous');
    return rows.map(row => missing
      ? { ...row, status: 'incompatible', reason: 'priority_field_missing_or_ambiguous' }
      : { ...row, status: 'unknown', reason: 'github_unavailable' });
  }
}

function priorityBinding(row: Pick<Binding, 'kind' | 'path' | 'value'>, options: string[]): Binding {
  const matches = options.filter(option => option === row.value).length;
  if (matches === 1) return { ...row, status: 'confirmed', reason: 'priority_confirmed', options };
  return { ...row, status: matches === 0 ? 'missing' : 'incompatible',
    reason: matches === 0 ? 'priority_missing' : 'priority_ambiguous', options,
    detail: `Native Priority option ${row.value} missing or ambiguous. Available options: ${options.join(', ')}` };
}
