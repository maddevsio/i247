import { readT3ProviderUsage } from '../ade/t3/provider-usage.js';
import { t3LaunchProjection, t3Profile } from '../ade/t3/profile-settings.js';
import type { FactoryConfig } from '../config/config.js';
import type { readStartupBriefing } from './bootstrap.js';

export async function observeT3LaunchProfiles(config: FactoryConfig, rows: ReturnType<typeof readStartupBriefing>['launch'], session?: string) {
  const inventory = await readT3ProviderUsage(session, config.t3?.environmentId).catch(() => undefined);
  return rows.map(row => {
    const profile = t3Profile(config, row.role, config.profiles[row.profile], inventory);
    if (profile.selection && !profile.problems.length) {
      return { ...row, environmentId: inventory!.environmentId, ...t3LaunchProjection(profile.selection, row.placement) };
    }
    return { ...row, profileProblems: profile.problems };
  });
}
