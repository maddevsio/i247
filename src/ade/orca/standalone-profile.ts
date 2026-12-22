import type { FactoryConfig } from '../../config/config.js';
import { portableSchedule } from './portable-schedule.js';

export function orcaStandaloneProfileProblem(config: FactoryConfig, role: string) {
  const provider = config.profiles[config.roles[role].profile].provider;
  if (provider === 'codex') return;
  const timerEnabled = portableSchedule(config, role)?.[1].enabled;
  if (provider === 'claude' && !timerEnabled) return;
  const route = timerEnabled
    ? 'the Orca Workspace Automation Chat + Reuse timer'
    : 'the ordinary Orca standalone chat route';
  return `Orca standalone binding requires native Codex chat; ${role} uses ${provider}. Unsupported route: ${route}. Ask the OWNER whether to use a native Codex profile for this Orca route or retain the current profile on a compatible ADE such as T3. Verify the alternative before applying it.`;
}
