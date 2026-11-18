import { VerbRefusal } from '../model/verb-refusal.js';
import { localBriefing } from '../bootstrap/briefing-mode.js';
import type { CliContext } from './cli-input.js';
import { commandRegistrations } from '../commands/registry.js';
import { loadConfig } from '../config/config-file.js';
import { readTrackedConfig } from '../config/tracked-config.js';
import { assertProject } from '../config/project-identity.js';

/** Resolve the single installation before quota/admission, so omitting an alias cannot bypass policy. */
export function selectInstallation(context: CliContext) {
  const { command, values, positionals } = context;
  if (!requiresInstallation(context)) return;
  if (!values.config) throw new VerbRefusal(`${command} requires i247.yaml: missing in the current directory and its parents; run i247 init --defaults from the project root. Use --config for intentional external operations.`);
  if (command === 'config' && positionals[1] === 'check') return;
  const observer = localBriefing(command, values) || command === 'owner-report' || command === 'state' || command === 'config' && positionals[1] !== 'apply';
  const selected = observer ? readTrackedConfig(values.config) : loadConfig(values.config);
  if (values.project) assertProject(selected, values.project);
  values.project ??= selected.id;
}

function requiresInstallation({ command, values, positionals }: CliContext) {
  if (['init', 'start'].includes(command)) return false;
  if (command === 'owner-report' && !values.config) return false;
  if (command === 'config' && positionals[1] === 'reference') return false;
  return command === 'github-call' || commandRegistrations.find(entry => entry.name === command)?.inputs.includes('--project');
}
