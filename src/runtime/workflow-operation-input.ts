import { realpathSync } from 'node:fs';
import type { CliContext } from '../cli/cli-input.js';
import { loadConfig } from '../config/config-file.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export function configuredWorkflowOperation(values: CliContext['values'], action: string) {
  if (!values.config) throw new VerbRefusal('Select the existing workflow installation with --config.');
  const path = realpathSync(values.config);
  const config = loadConfig(path);
  const contract = config.githubReadiness;
  if (!contract || !config.t3?.management) throw new VerbRefusal(`${action} requires a configured T3 installation and GitHub project.`);
  return { path, config, contract, issue: githubNumberSchema.parse(Number(values.issue)) };
}

export function workflowOperationInput(values: CliContext['values'], action: string) {
  const installation = configuredWorkflowOperation(values, action);
  return {
    ...installation,
    candidate: { repository: installation.contract.repository, pr: githubNumberSchema.parse(Number(values.pr)), head: commitShaSchema.parse(values.sha) },
  };
}
