import { observeInvocation } from '../state/state-guards.js';
import { loadConfig } from '../config/config-file.js';
import { commandRegistrations } from '../commands/registry.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { requireSessionPlacement } from '../config/state/bindings.js';
import { authorize } from '../config/authorization.js';
import { assertManagementRunning } from '../runtime/management-state.js';

import type { FactoryConfig } from '../config/config.js';
import type { CliContext } from './cli-input.js';

export function admitCliWriter(context: CliContext) {
  const { command, values } = context;
  if (!values.config || !values.project || (command !== 'github-call' && !commandRegistrations.some(entry => entry.name === command && entry.releasedWriter))) return;
  const config = loadConfig(values.config);
  const newWork = ['github-call', 'task-start', 'task-assign', 'deliver', 'deliver-queue', 'ci-dispatch', 'task-new', 'task-edit'].includes(command);
  if (newWork && config.t3?.management) assertManagementRunning(config, values.config);
  const settings = config.githubReadiness;
  if (settings) requireReleasedWriter(settings.testFixture, values.config);
  observeInvocation(config, `Actual CLI writer invocation: ${command}`, newWork);
  admitPlacement(config, context);
  return settings ? config : undefined;
}

function admitPlacement(config: FactoryConfig, { command, values }: CliContext) {
  if (!values.role || !values.session) return;
  const actor = { role: values.role, sessionId: values.session };
  if (command === 'task-start') {
    authorize(config, actor, 'github.update');
    authorize(config, actor, 'work.submit');
  }
  requireSessionPlacement(config, actor, values.issue, command === 'task-start');
}
