import { VerbRefusal } from '../model/verb-refusal.js';
import { localBriefing } from '../bootstrap/briefing-mode.js';
import type { CliContext } from './cli-input.js';
import { commandRegistrations } from '../commands/registry.js';
import { loadConfig } from '../config/config-file.js';
import { readTrackedConfig } from '../config/tracked-config.js';

/** Resolve the single installation before quota preparation and admission. */
export function selectInstallation(context: CliContext) {
  const { command, values, positionals } = context;
  if (!requiresInstallation(context)) return;
  if (!values.config) throw new VerbRefusal(`${command} requires i247.yaml: missing in the current directory and its parents; run i247 init --t3-project PROJECT --t3-environment ENVIRONMENT from the project root. Use --config for intentional external operations.`);
  if (command === 'config' && positionals[1] === 'check') return;
  const observer = localBriefing(command, values) || command === 'state' || command === 'config' && positionals[1] !== 'apply';
  const selected = observer ? readTrackedConfig(values.config) : loadConfig(values.config);
  values.project = selected.id;
}

function requiresInstallation({ command, positionals }: CliContext) {
  if (command === 'config' && positionals[1] === 'reference') return false;
  return command === 'github-call' || commandRegistrations.some(entry => entry.name === command && entry.installation);
}
