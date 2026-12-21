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
  return `Orca standalone binding requires native Codex chat; ${role} uses ${provider}. Unsupported route: ${route}. Choose a compatible profile or a different route.`;
}
