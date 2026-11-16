import { resolvePolicies } from '../config/policy-resolve.js';
import { decisionGuidance, policyGuidance, startupValidation, taskHandoffs, workflowGuidance } from './bootstrap-guidance.js';
import { startupInputs, startupProject } from './bootstrap-project.js';
import { communicationRules } from './communication.js';
import type { FactoryConfig } from '../config/config.js';

/** Read-only startup guidance: selecting a role here never grants a runtime identity. */
export function startupContext(config: FactoryConfig, roleId: string, projectId: string, configPath = 'config/i247.yaml', alias?: string): string {
  const context = startupInputs(config, roleId, projectId, configPath);
  const { role, selected } = context;
  const output = JSON.stringify({
    ...startupProject(context),
    ...startupValidation(context),
    ...communicationRules(context, alias),
    ...taskHandoffs(context),
    policies: [...policyGuidance(), ...resolvePolicies(config, projectId, { role: roleId, point: 'briefing' })],
    ...decisionGuidance(context),
    ...workflowGuidance(context),
  }, (key, value: unknown) => typeof value === 'string' && key !== 'command' ? selected(value) : value, 2) + '\n';

  // Apply command selectors only to harness guidance, never configured launch payloads.
  return JSON.stringify({
    ...JSON.parse(output),
    profile: { id: role.profile, ...config.profiles[role.profile] },
    launch: roleId === config.topology.coordinator ? Object.entries(config.roles).map(([id, settings]) => ({ role: id, profile: settings.profile, ...config.profiles[settings.profile] })) : null,
  }, null, 2) + '\n';
}
