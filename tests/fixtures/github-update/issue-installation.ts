import { onTestFinished, vi } from 'vitest';
import type { FactoryConfig } from '../../../src/config/config.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import type { BodyState } from '../../../src/publication/github-body.js';
import * as issueState from '../../../src/publication/installation-issue-state.js';
import { resumeOwnerStop } from '../../../src/state/state-resume.js';
import { temporaryDirectory } from '../temp-directory.js';

export function issueInstallation(config: FactoryConfig) {
  const directory = temporaryDirectory('i247-issue-state-');
  onTestFinished(directory.remove);
  config.state.directory = directory.path;
  coreStore(config).initialize();
  resumeOwnerStop(config, `owner-resume:${config.id}`, 'Isolated fixture setup');
  const run = <T>(operation: () => T) => issueState.withIssueInstallation(config, operation);
  const read = (url: string, body: string) => run(() => issueState.readIssueFacts({ html_url: url, body }, config.githubReadiness?.taskSections));
  const seed = (facts: BodyState, body: string) => run(() => issueState.saveIssueFacts(facts, read(facts.issue, body)?.version ?? 0));
  const clear = (url: string) => coreStore(config).update((state, save) => {
    if (!state?.issueFacts) return;
    delete state.issueFacts[url.toLowerCase()];
    save(state);
  });
  return { run, read, seed, clear };
}

export function afterIssueFactsSaved(observe: (state: BodyState) => void) {
  const save = issueState.saveIssueFacts;
  const spy = vi.spyOn(issueState, 'saveIssueFacts').mockImplementation((...args) => {
    save(...args);
    observe(args[0]);
  });
  onTestFinished(() => spy.mockRestore());
  return spy;
}
