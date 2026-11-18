import { resolvePolicies } from '../config/policy-resolve.js';
import { decisionGuidance, policyGuidance, startupValidation, taskHandoffs, workflowGuidance } from './bootstrap-guidance.js';
import { startupInputs, startupProject } from './bootstrap-project.js';
import { communicationRules } from './communication.js';
import type { FactoryConfig } from '../config/config.js';

/** Read-only startup guidance: selecting a role here never grants a runtime identity. */
export function startupContext(config: FactoryConfig, roleId: string, projectId: string, configPath = 'i247.yaml', alias?: string, observe = true): string {
  const context = startupInputs(config, roleId, projectId, configPath);
  const { role, selected } = context;
  const output = JSON.stringify({
    ...startupProject(context, observe),
    ...startupValidation(context),
    ...communicationRules(context, alias),
    ...taskHandoffs(context),
    policies: [...policyGuidance(), ...resolvePolicies(config, { role: roleId, point: 'briefing' })],
    ...decisionGuidance(context),
    ...workflowGuidance(context),
  }, (key, value: unknown) => typeof value === 'string' && key !== 'command' ? selected(value) : value, 2) + '\n';

  // Apply command selectors only to harness guidance, never configured launch payloads.
  return JSON.stringify({
    ...JSON.parse(output),
    profile: { id: role.profile, ...config.profiles[role.profile] },
    executionTopology: {
      entrypoint: config.topology.entrypoint, coordinator: config.topology.coordinator,
      actors: config.topology.actors, current: config.topology.actors[roleId],
    },
    launch: launchProfiles(config, roleId),
  }, null, 2) + '\n';
}

/** Placement describes eligible host requests, never permission or task admission. */
function launchProfiles(config: FactoryConfig, roleId: string) {
  const graph = config.topology.actors;
  return Object.entries(config.roles).filter(([id]) => graph[id].placement === 'delegate'
    ? graph[id].parent === roleId : roleId === config.topology.entrypoint && id !== roleId)
    .map(([id, settings]) => ({ role: id, profile: settings.profile, ...config.profiles[settings.profile],
      placement: graph[id].placement, parent: graph[id].parent,
      hostTool: graph[id].placement === 'delegate' ? 'delegate_task' : 't3_thread_launch',
    }));
}
