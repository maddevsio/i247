import { localBriefing } from '../bootstrap/briefing-mode.js';
import { configurationContext } from './config-application-context.js';
import { progressQuiet } from '../platform/command-progress.js';
import type { CliContext } from '../cli/cli-input.js';
import type { FactoryConfig } from '../config/config.js';
import { loadConfig } from '../config/config-file.js';
import { policyRegistry } from '../config/policy-registry.js';
import { resolvePolicies } from '../config/policy-resolve.js';
import { deliveryStageRoles, readWorkflow } from '../config/workflow.js';

/** Notices use effective config and stderr, preserving machine-readable results. */
export function policyNotices({ values, command }: CliContext) {
  if (localBriefing(command, values)) return;
  if (values.quiet || progressQuiet() || !values.config || !values.project || (!values.role && !['board', 'ci-status', 'ci-dispatch'].includes(command))) return;
  if (!policyRegistry.some(unit => unit.deliver.some(point => point.point === 'turn' && point.verbs?.includes(command)))) return;
  let config;
  try { config = loadConfig(values.config); }
  catch { return; }
  if (!(config.id === values.project)) return;
  deliveryContextNotice(config, values, command);
  const roles = noticeRoles(config, values.role);
  for (const line of new Set((roles.length ? roles : ['']).flatMap(role => resolvePolicies(config, { role, verb: command, point: 'turn' })))) {
    process.stderr.write(`NOTICE · ${line}\n`);
  }
}

function deliveryContextNotice(config: FactoryConfig, values: CliContext['values'], command: string) {
  if (!['board', 'task-assign', 'deliver-queue'].includes(command)) {
    return;
  }

  const workflow = readWorkflow(config, config);
  const deliveryRoles = workflow ? deliveryStageRoles(workflow) : [];
  const role = values.role ?? (deliveryRoles.length === 1 ? deliveryRoles[0] : undefined);
  const context = role ? configurationContext(config, values.project!, values.config!, role) : undefined;
  if (context) process.stderr.write(context.text);
}

function noticeRoles(config: FactoryConfig, role?: string) {
  const workflow = readWorkflow(config, config);
  return role ? [role] : [...new Set([...(config.workflow?.entry?.roles ?? []), ...(workflow ? deliveryStageRoles(workflow) : [])])];
}
