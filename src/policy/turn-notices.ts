import { progressQuiet } from '../cli/command-progress.js';
import type { CliContext } from '../cli/cli-input.js';
import { loadConfig } from '../config/config-file.js';
import { policyRegistry } from './registry.js';
import { resolvePolicies } from './resolve.js';

/** Notices use effective config and stderr, preserving machine-readable results. */
export function policyNotices({ values, command }: CliContext) {
  if (values.quiet || progressQuiet() || !values.config || !values.project || (!values.role && !['board', 'ci-status', 'ci-dispatch'].includes(command))) return;
  if (!policyRegistry.some(unit => unit.deliver.some(point => point.point === 'turn' && point.verbs?.includes(command)))) return;
  let config;
  try { config = loadConfig(values.config); }
  catch { return; }
  if (!Object.hasOwn(config.projects, values.project)) return;
  for (const line of resolvePolicies(config, values.project, { role: values.role ?? config.topology.coordinator, verb: command, point: 'turn' })) {
    process.stderr.write(`NOTICE · ${line}\n`);
  }
}
