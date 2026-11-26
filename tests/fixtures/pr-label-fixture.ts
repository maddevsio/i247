import { readTrackedConfig as loadConfig } from '../../src/config/tracked-config.js';
import { prReference } from '../../src/pr/pr-reference.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';

export function labelSettings() {
  return readinessForIssue(loadConfig(new URL('./factory.yaml', import.meta.url).pathname).githubReadiness!, 8);
}

export function bulkLabels(count: number) {
  return { repository: { label: { id: 'update' }, pullRequests: { pageInfo: { hasNextPage: false }, nodes: Array.from({ length: count }, (_, index) => ({
    id: `pr${index}`, number: 20 + index, baseRefName: 'main', body: [
      '## Summary', '', 'Implementation.', '', 'Closes #8', '', '## Evidence', '',
      `Candidate: ${prReference(`https://github.com/maddevsio/i247/commit/${'a'.repeat(40)}`)}`,
      '', '## Notes', '', 'None.', '', '## Final acceptance', '',
    ].join('\n'), labels: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'ready', name: 'state:ready-to-deliver' }, { id: 'bug', name: 'bug' }] },
  })) } } };
}
