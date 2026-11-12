import { loadConfig } from './config-file.js';
import { checkoutCommands } from './task-checkout.js';
import { verbCommands } from './verb-cli.js';
import { VerbRefusal } from './verb-refusal.js';
import { requireReleasedWriter } from './writer-release.js';

import type { CliContext } from './cli-input.js';

export function admitCliWriter(context: CliContext) {
  const { command, values } = context;
  if ([...verbCommands, 'finding', 'ci-dispatch', 'deliver-queue', 'task-edit', 'task-new', 'github-call', 'pr-status-update', 'pr-check', 'task-deliver'].includes(command) && values.config && values.project) {
    const config = loadConfig(values.config);
    const settings = config.projects[values.project]?.githubReadiness;
    if (settings) requireReleasedWriter(settings.testFixture, values.config, values.project);
  }
}

export function validateCliSelectors(context: CliContext) {
  const { command, values } = context;
  if (command !== 'verify' && [values.task, values.revision, values.check, ...(checkoutCommands.includes(command) ? [] : [values.checkout])].some(value => value !== undefined)) throw new VerbRefusal('Verification selectors require verify');
}
