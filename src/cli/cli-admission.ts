import { observeInvocation } from '../state/state-guards.js';
import { loadConfig } from '../config/config-file.js';
import { commandRegistrations } from '../commands/registry.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { requireSessionPlacement } from '../config/state/bindings.js';

import type { FactoryConfig } from '../config/config.js';
import type { CliContext } from './cli-input.js';

export function admitCliWriter(context: CliContext) {
  const { command, values } = context;
  if ((command === 'github-call' || commandRegistrations.some(entry => entry.name === command && entry.releasedWriter)) && values.config && values.project) {
    const config = loadConfig(values.config);
    const settings = config?.githubReadiness;
    if (settings) requireReleasedWriter(settings.testFixture, values.config, values.project);
    invalidateStoppedBoundary(config, command);
    if (values.role && values.session) requireSessionPlacement(config, { role: values.role, sessionId: values.session }, values.issue);
    return settings ? config : undefined;
  }
}

function invalidateStoppedBoundary(config: FactoryConfig, command: string) {
  const newWork = ['github-call', 'task-start', 'task-assign', 'deliver', 'deliver-queue', 'ci-dispatch', 'task-new', 'task-edit'].includes(command);
  observeInvocation(config, `Actual CLI writer invocation: ${command}`, newWork);
}
