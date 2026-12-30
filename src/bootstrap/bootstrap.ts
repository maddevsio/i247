import { hostGuidance } from '../ade/guidance.js';
import type { Caller } from '../ade/caller.js';
import { prettyJson } from '../output/json.js';
import { resolvePolicies } from '../config/policy-resolve.js';
import { decisionGuidance, policyGuidance, startupValidation, taskHandoffs, workflowGuidance } from './guidance.js';
import { startupInputs, startupProject, type StartupInputs } from './project.js';
import { communicationRules } from './communication.js';
import type { FactoryConfig } from '../config/config.js';
import type { renderBoard } from '../board/render-board.js';
import type { renderSensorAlerts } from '../sensors/sensor-alerts.js';
import type { configurationContext } from '../policy/config-application-context.js';
import type { matchedAdrs } from '../adr/project.js';
import type { t3LaunchProjection } from '../ade/t3/profile-settings.js';
import type { Evidence } from '../ade/profile.js';

type StartupBriefing = ReturnType<typeof startupFields> & {
  profile: { id: string } & FactoryConfig['profiles'][string];
  executionTopology: {
    entrypoint: FactoryConfig['topology']['entrypoint'];
    actors: FactoryConfig['topology']['actors'];
    current: FactoryConfig['topology']['actors'][string];
  };
  launch: (ReturnType<typeof launchProfiles>[number] & Partial<ReturnType<typeof t3LaunchProjection>> & {
    environmentId?: string; profileProblems?: Evidence[];
  })[];
  configuration?: ReturnType<typeof configurationContext>;
  board?: Parameters<typeof renderBoard>[0];
  sensorAlerts?: Parameters<typeof renderSensorAlerts>[0];
  adrs?: ReturnType<typeof matchedAdrs>;
};

/** Read-only startup guidance: selecting a role here never grants a runtime identity. */
export function startupContext(config: FactoryConfig, roleId: string, projectId: string, configPath?: string, alias?: string, observe = true, caller?: Caller): string {
  const context = startupInputs(config, roleId, projectId, configPath, caller);
  const { role, selected } = context;
  const { operatingRules, ...fields } = startupFields(context, observe, alias);
  const output = prettyJson(fields,
    (key, value: unknown) => typeof value === 'string' && key !== 'command' ? selected(value) : value);
  const guidance = JSON.parse(output) as typeof fields;

  // Apply command selectors only to harness guidance, never configured launch payloads.
  return prettyJson({
    ...guidance,
    operatingRules,
    profile: { id: role.profile, ...config.profiles[role.profile] },
    executionTopology: {
      entrypoint: config.topology.entrypoint,
      actors: config.topology.actors, current: config.topology.actors[roleId],
    },
    launch: launchProfiles(config, roleId, caller),
  }) + '\n';
}

function startupFields(context: StartupInputs, observe: boolean, alias?: string) {
  return {
    ...startupProject(context, observe),
    sessionPlaceholder: context.ade.session,
    ...startupValidation(context),
    ...communicationRules(context, alias),
    ...taskHandoffs(context),
    permissions: context.role.permissions,
    policies: [...policyGuidance(), ...resolvePolicies(context.config, { role: context.roleId, point: 'briefing', orca: context.ade.localTaskReadback })],
    ...decisionGuidance(context),
    ...workflowGuidance(context),
  };
}

/** Decode the internal snapshot serialized by startupContext or enriched by the CLI. */
export function readStartupBriefing(source: string): StartupBriefing {
  return JSON.parse(source) as StartupBriefing;
}

/** Placement describes eligible host requests, never permission or task admission. */
function launchProfiles(config: FactoryConfig, roleId: string, caller?: Caller) {
  const graph = config.topology.actors;
  const tool = hostGuidance(caller?.backend).placementTool;
  return Object.entries(config.roles).filter(([id]) => graph[id].placement === 'delegate'
    ? graph[id].parent === roleId : roleId === config.topology.entrypoint && id !== roleId)
    .map(([id, settings]) => ({ role: id, profile: settings.profile, ...config.profiles[settings.profile],
      placement: graph[id].placement, parent: graph[id].parent,
      ...(tool && { hostTool: tool(graph[id].placement === 'delegate') }),
    }));
}
