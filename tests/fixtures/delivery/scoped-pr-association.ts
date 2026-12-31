import type { BodyState } from '../../../src/publication/github-body.js';
import type { githubFixture } from '../github-fixture.js';

export function seedScopedPrAssociation(f: ReturnType<typeof githubFixture>) {
  const state = f.state();
  retainFixturePr(state, 8, 17);
  f.setState(state);
}

export function retainFixturePr(state: BodyState, issue: number, pr: number) {
  state.requests.push({
    id: 'fixture-pr-create', digest: 'a'.repeat(64), publication: null,
    command: { verb: 'pr-create', issue, pr, alias: 'worker', role: 'implementer', assignmentId: state.assignment!.id,
      head: null, startedAt: state.updatedAt, finishedAt: state.updatedAt, exit: 0 },
  });
}


export function refreshPullList(pr: number, issue: { number: number; html_url: string; body: string }) {
  const pull = { id: 'PR' + pr, number: pr, baseRefName: 'main',
    closingIssuesReferences: { nodes: [{ number: issue.number, url: issue.html_url, body: issue.body }] },
    labels: { pageInfo: { hasNextPage: false }, nodes: [] },
  };
  return JSON.stringify({ data: { repository: { label: null, pullRequests: { pageInfo: { hasNextPage: false }, nodes: [pull] } }, rateLimit: { cost: 1 } } });
}
