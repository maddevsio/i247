import { readTrackedConfig as loadConfig } from '../../src/config/tracked-config.js';
import { replaceBodyState } from './github-update/legacy-issue-body.js';
import { canonicalState, canonicalText } from './github-fixture.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';

export function labelSettings() {
  return readinessForIssue(loadConfig(new URL('./factory.yaml', import.meta.url).pathname).githubReadiness!, 8);
}

export function bulkLabels(count: number, seed?: (issue: ReturnType<typeof canonicalState>) => void) {
  const nodes = Array.from({ length: count }, (_, index) => {
    const number = 20 + index;
    const issue = canonicalState(number + 100);
    issue.requests.push({ id: 'published', digest: 'a'.repeat(64),
      publication: { pr: number, sha: 'a'.repeat(40), workCycle: 1, status: 'published', error: null } });
    seed?.(issue);
    return {
      id: `pr${index}`, number, baseRefName: 'main',
      closingIssuesReferences: { nodes: [{ number: number + 100, url: issue.issue, body: replaceBodyState(canonicalText, issue) }] },
      labels: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'ready', name: 'state:ready-to-deliver' }, { id: 'bug', name: 'bug' }] },
    };
  });
  return { repository: { label: { id: 'update' }, pullRequests: { pageInfo: { hasNextPage: false }, nodes } } };
}
