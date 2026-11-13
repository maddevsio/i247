import { loadConfig } from '../config/config-file.js';
import { commandRegistrations } from '../commands/registry.js';
import { requireReleasedWriter } from '../github/writer-release.js';

import type { CliContext } from './cli-input.js';

export function admitCliWriter(context: CliContext) {
  const { command, values } = context;
  if ((command === 'github-call' || commandRegistrations.some(entry => entry.name === command && entry.releasedWriter)) && values.config && values.project) {
    const config = loadConfig(values.config);
    const settings = config.projects[values.project]?.githubReadiness;
    if (settings) requireReleasedWriter(settings.testFixture, values.config, values.project);
  }
}
