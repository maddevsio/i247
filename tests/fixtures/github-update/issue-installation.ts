import { onTestFinished } from 'vitest';
import type { FactoryConfig } from '../../../src/config/config.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import type { BodyState } from '../../../src/publication/github-body.js';
import { readIssueFacts, saveIssueFacts, withIssueInstallation } from '../../../src/publication/installation-issue-state.js';
import { resumeOwnerStop } from '../../../src/state/state-resume.js';
import { temporaryDirectory } from '../temp-directory.js';

export function issueInstallation(config: FactoryConfig) {
  const directory = temporaryDirectory('i247-issue-state-');
  onTestFinished(directory.remove);
  config.state.directory = directory.path;
  coreStore(config).initialize();
  resumeOwnerStop(config, `owner-resume:${config.id}`, 'Isolated fixture setup');
  const run = <T>(operation: () => T) => withIssueInstallation(config, operation);
  const read = (url: string, body: string) => run(() => readIssueFacts({ html_url: url, body }, config.githubReadiness?.taskSections));
  const seed = (facts: BodyState, body: string) => run(() => saveIssueFacts(facts, read(facts.issue, body)?.version ?? 0));
  return { run, read, seed };
}
