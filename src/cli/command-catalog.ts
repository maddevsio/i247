import { VerbRefusal } from './verb-refusal.js';
import { commandRegistrations } from '../commands/registry.js';
import { z } from 'zod';
import { capabilitySchema, type FactoryConfig } from '../config/config.js';
import { commandFields, schemaDocument, schemaFlags } from './command-schema.js';

export const decisionNotesGuidance = 'The command writes the header <marker>: <VERDICT> @ <sha> and the request marker. Write only the body in NOTES: findings / Checked / For a human, as required; do not repeat the header or request marker.';

/** Supported CLI commands; permissions are internal filters, never advertised endpoints. */
export const commandCatalog = z.array(z.strictObject({
  name: z.string().regex(/^[a-z][a-z-]*$/), inputs: z.string().min(1), description: z.string().min(1),
  permission: capabilitySchema.nullable(),
})).min(1).parse(commandRegistrations.map(({ name, inputs, description, permission }) => ({ name, inputs, description, permission })));

function availableCommands(config: FactoryConfig, role: string) {
  if (!Object.hasOwn(config.roles, role)) throw new Error(`Unknown role: ${role}`);
  const coordinatorCommands = ['handover', 'task-assign', 'task-release', 'task-ready', 'deliver', 'deliver-queue'];
  const permissions = config.roles[role].permissions;
  const issueWrites = ['task-new', 'task-edit', 'finding', 'task-triage'];
  return commandCatalog.filter(command => (!coordinatorCommands.includes(command.name) || role === config.topology.coordinator)
    && (!issueWrites.includes(command.name) || permissions.includes('github.update'))
    && (command.permission === null || permissions.includes(command.permission)));
}

/** Briefing advertises read commands and role verbs; compatibility stays callable. */
export function roleCommands(config: FactoryConfig, role: string) {
  const advertised = ['task-triage', 'finding', 'handover', 'briefing', 'task-status', 'pr-status', 'ci-status', 'capacity',
    'task-new', 'task-edit', 'task-assign', 'task-release', 'task-ready', 'deliver', 'deliver-queue', 'task-reconcile', 'task-start', 'task-result', 'review', 'decide', 'board'];
  return availableCommands(config, role).filter(command => advertised.includes(command.name) && (command.name !== 'board' || (role === config.topology.coordinator || config.roles[role].permissions.includes('supervision.read'))))
    .map(({ name, inputs, description }) => ({ command: `i247 ${name}`, inputs, description }));
}

/** Uses the same operation schemas as execution, so help cannot drift into a second protocol. */
export function commandHelp(config: FactoryConfig, role: string, command: string, project: string, configPath: string) {
  if (!Object.hasOwn(config.projects, project)) throw new Error('Unknown project');
  const entry = availableCommands(config, role).find(entry => entry.name === command);
  if (!entry) throw new VerbRefusal('Command unavailable for configured role');
  const selectors = `--project '${project.replaceAll("'", "'\\''")}' --config '${configPath.replaceAll("'", "'\\''")}'`;
  const shape = commandFields(command);
  const selected = `--config '${configPath.replaceAll("'", "'\\''")}'${shape.role ? ` --role ${role}` : ''}${shape.session ? ' --session <actual-T3-thread-id>' : ''}`;
  return { command: `i247 ${command} ${selected} --input request.json`, schema: schemaDocument(command, { project, role }, config),
    flags: schemaFlags(command), next: `${decisionNotesGuidance} Read i247 task-status ${selectors} --issue N for canonical version, ownership, cycle, criteria and next action. Use JSON for writes with text; include project '${project}' in the payload.` };
}
