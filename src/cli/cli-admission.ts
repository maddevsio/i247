import { loadConfig } from '../config/config-file.js';
import { verbCommands } from './verb-cli.js';
import { requireReleasedWriter } from '../github/writer-release.js';

import type { CliContext } from './cli-input.js';

export function admitCliWriter(context: CliContext) {
  const { command, values } = context;
  if ([...verbCommands, 'finding', 'ci-dispatch', 'deliver-queue', 'task-edit', 'task-new', 'github-call', 'pr-status-update', 'pr-check', 'task-deliver'].includes(command) && values.config && values.project) {
    const config = loadConfig(values.config);
    const settings = config.projects[values.project]?.githubReadiness;
    if (settings) requireReleasedWriter(settings.testFixture, values.config, values.project);
  }
}
