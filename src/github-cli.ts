

import { githubCommandContext } from './github-cli-context.js';
import { githubCommandInput } from './github-cli-input.js';
import { checkGithubCandidate, publishGithubReadiness } from './github-cli-publication.js';
import { showGithubPr, showGithubTask } from './github-cli-read.js';

/** Public projections, publisher and delivery gate share explicit issue and shared task criteria. */
export function runGithubCommand(command: string, values: Record<string, string | undefined>, positionals: string[], write: (value: string) => void): void | Promise<void> {
  const { task, gate, publishing, selector } = githubCommandInput(command, values, positionals);
  const context = githubCommandContext(values, publishing);
  if (task) return showGithubTask(context, selector, values, write);
  if (gate) return checkGithubCandidate(command, context, selector, values, write);
  if (command === 'pr-status-update') return publishGithubReadiness(context, selector, values, write);
  return showGithubPr(context, selector, values, write);
}
