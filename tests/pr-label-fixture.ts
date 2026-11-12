import { loadConfig } from '../src/config-file.js';
import { readinessForIssue } from '../src/pr-observation.js';

export function labelSettings() {
  return readinessForIssue(loadConfig(new URL('../examples/factory.yaml', import.meta.url).pathname).projects.sample.githubReadiness!, 8);
}

export function bulkLabels(count: number) {
  return { repository: { label: { id: 'update' }, pullRequests: { pageInfo: { hasNextPage: false }, nodes: Array.from({ length: count }, (_, index) => ({
    id: `pr${index}`, number: 20 + index, baseRefName: 'main', baseRefOid: 'b'.repeat(40), headRefOid: 'a'.repeat(40),
    mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', labels: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'ready', name: 'state:ready-to-deliver' }, { id: 'bug', name: 'bug' }] },
  })) } } };
}
