import { localBriefing } from '../bootstrap/briefing-mode.js';
import { configurationContext } from './config-application-context.js';
import { progressQuiet } from '../platform/command-progress.js';
import type { CliContext } from '../cli/cli-input.js';
import { loadConfig } from '../config/config-file.js';
import { policyRegistry } from '../config/policy-registry.js';
import { resolvePolicies } from '../config/policy-resolve.js';

/** Notices use effective config and stderr, preserving machine-readable results. */
export function policyNotices(context: CliContext) {
  const { values, command } = context;
  if (skipNotices(context)) return;
  if (!policyRegistry.some(unit => unit.deliver.some(point => point.point === 'turn' && point.verbs?.includes(command)))) return;
  let config;
  try { config = loadConfig(values.config!); }
  catch { return; }
  if (!(config.id === values.project)) return;
  if (['board', 'task-assign', 'deliver-queue'].includes(command)) {
    const context = configurationContext(config, values.project!, values.config!, values.role ?? config.topology.coordinator);
    if (context) process.stderr.write(context.text);
  }
  for (const line of resolvePolicies(config, { role: values.role ?? config.topology.coordinator, verb: command, point: 'turn' })) {
    process.stderr.write(`NOTICE · ${line}\n`);
  }
}

function skipNotices({ values, command }: CliContext) {
  return values.quiet || progressQuiet() || !values.config || !values.project
    || (!values.role && !['board', 'ci-status', 'ci-dispatch'].includes(command)) || localBriefing(command, values);
}
