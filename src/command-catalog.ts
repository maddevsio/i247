import { VerbRefusal } from './verb-refusal.js';
import commandMetadata from './commands.json' with { type: 'json' };
import { z } from 'zod';
import { capabilitySchema, type FactoryConfig } from './config.js';
import { githubUpdateInput, githubDecisionInput } from './github-update.js';

export const decisionNotesGuidance = 'The command writes the header <marker>: <VERDICT> @ <sha> and the request marker. Write only the body in NOTES: findings / Checked / For a human, as required; do not repeat the header or request marker.';

/** Supported CLI commands; permissions are internal filters, never advertised endpoints. */
export const commandCatalog = z.array(z.strictObject({
  name: z.string().regex(/^[a-z][a-z-]*$/), inputs: z.string().min(1), description: z.string().min(1),
  permission: capabilitySchema.nullable(),
})).min(1).parse(commandMetadata);

function availableCommands(config: FactoryConfig, role: string) {
  if (!Object.hasOwn(config.roles, role)) throw new Error(`Unknown role: ${role}`);
  return commandCatalog.filter(command => (!['finding', 'metadata-migrate', 'handover', 'task-new', 'task-edit', 'task-assign', 'task-release', 'task-ready', 'deliver', 'deliver-queue'].includes(command.name) || role === config.topology.coordinator || (['task-new', 'task-edit', 'finding'].includes(command.name) && role === 'supervisor')) && (command.permission === null || config.roles[role].permissions.includes(command.permission)));
}

/** Briefing advertises read commands and role verbs; compatibility stays callable. */
export function roleCommands(config: FactoryConfig, role: string) {
  const advertised = ['finding', 'handover', 'briefing', 'task-status', 'pr-status', 'ci-status', 'capacity',
    'metadata-migrate', 'task-new', 'task-edit', 'task-assign', 'task-release', 'task-ready', 'deliver', 'deliver-queue', 'task-reconcile', 'task-start', 'task-result', 'review', 'decide', 'board'];
  return availableCommands(config, role).filter(command => advertised.includes(command.name) && (command.name !== 'board' || [config.topology.coordinator, 'supervisor'].includes(role)))
    .map(({ name, inputs, description }) => ({ command: `i247 ${name}`, inputs, description }));
}

/** Uses the same operation schemas as execution, so help cannot drift into a second protocol. */
export function commandHelp(config: FactoryConfig, role: string, command: string, project: string, configPath: string) {
  if (!Object.hasOwn(config.projects, project)) throw new Error('Unknown project');
  if (command === 'review' || command === 'decide') {
    const entry = availableCommands(config, role).find(entry => entry.name === command);
    if (!entry) throw new VerbRefusal('Command unavailable for configured role');
    return { command: `i247 ${command} ${entry.inputs}`, schema: null, next: decisionNotesGuidance };
  }
  const schema = command === 'task-update' ? githubUpdateInput : command === 'task-decision' ? githubDecisionInput : undefined;
  if (!schema) throw new VerbRefusal('Input schema help supports task-update and task-decision; use i247 help for verb parameters');
  if (!availableCommands(config, role).some(entry => entry.name === command)) throw new Error('Command unavailable for configured role');
  return { command: `i247 ${command} --role ${role} --project '${project.replaceAll("'", "'\\''")}' --config '${configPath.replaceAll("'", "'\\''")}' --session <actual-T3-thread-id> --input-file operation.json`, schema: z.toJSONSchema(schema),
    next: `Read i247 task-status --project '${project.replaceAll("'", "'\\''")}' --config '${configPath.replaceAll("'", "'\\''")}' --issue N for canonical version, ownership, cycle, criteria and next action. Record start when work begins using start, then use checkpoint for owned input, output, resources, due time, wait/next and changed substantive progress. Use the actual assigned T3 thread as SESSION. Preserve requestId on explicit retry; never guess mechanical identifiers.` };
}
