import type { t3Profile } from '../../ade/t3/profile-settings.js';
import type { Binding } from './bindings.js';

const resolutionStatus = { missing: 'missing', unknown: 'unknown', ambiguous: 'incompatible', mismatch: 'incompatible' } as const;

export function t3ProfileBinding(row: Pick<Binding, 'kind' | 'path' | 'value' | 'provider' | 'model'>,
  resolution: ReturnType<typeof t3Profile>): Binding {
  const { account, problems } = resolution;
  const detail = problems.map(problem => problem.next).join(' ');
  if (account.verdict !== 'verified') return { ...row, detail, catalogStatus: 'unknown', accountStatus: 'unknown',
    status: resolutionStatus[account.verdict],
    reason: `instance_${account.verdict}`, options: [...account.candidates] };

  const { provider, access } = account;
  const entry = { ...row, account: provider.instanceId, accountStatus: access.status };
  const absent = provider.models?.length && !provider.catalogDigest ? 'missing' : 'unknown';
  const catalogStatus = provider.models?.some(model => model.slug === row.model) ? 'confirmed' : absent;
  if (access.status !== 'authenticated') return { ...entry, detail, catalogStatus,
    status: access.status === 'unknown' ? 'unknown' : 'incompatible', reason: access.reason };
  if (!problems.length) return { ...entry, catalogStatus, status: 'confirmed', reason: 'profile_available' };
  const mismatch = problems.some(problem => ['missing', 'mismatch', 'unsupported'].includes(problem.verdict));
  return { ...entry, detail, catalogStatus, status: mismatch ? 'incompatible' : 'unknown',
    reason: catalogStatus === 'missing' ? 'model_missing' : 'profile_settings_unverified' };
}
