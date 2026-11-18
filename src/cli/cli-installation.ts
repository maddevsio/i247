import { localBriefing } from '../bootstrap/briefing-mode.js';
import type { CliContext } from './cli-input.js';
import { commandRegistrations } from '../commands/registry.js';
import { loadConfig } from '../config/config-file.js';
import { readTrackedConfig } from '../config/tracked-config.js';
import { assertProject } from '../config/project-identity.js';

/** Resolve the single installation before quota/admission, so omitting an alias cannot bypass policy. */
export function selectInstallation(context: CliContext) {
  const { command, values, positionals } = context;
  const scoped = command === 'github-call' || commandRegistrations.find(entry => entry.name === command)?.inputs.includes('--project');
  if (!scoped || !values.config || ['init', 'start'].includes(command)) return;
  if (command === 'config' && ['check', 'reference'].includes(positionals[1])) return;
  const observer = localBriefing(command, values) || command === 'owner-report' || command === 'state' || command === 'config' && positionals[1] !== 'apply';
  const selected = observer ? readTrackedConfig(values.config) : loadConfig(values.config);
  if (values.project) assertProject(selected, values.project);
  values.project ??= selected.id;
}
