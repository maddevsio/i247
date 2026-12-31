import type { githubFixture } from '../github-fixture.js';

export function seedScopedPrAssociation(f: ReturnType<typeof githubFixture>) {
  const state = f.state();
  state.requests.push({
    id: 'fixture-pr-create', digest: 'a'.repeat(64), publication: null,
    command: { verb: 'pr-create', issue: 8, pr: 17, alias: 'worker', role: 'implementer', assignmentId: state.assignment!.id,
      head: null, startedAt: state.updatedAt, finishedAt: state.updatedAt, exit: 0 },
  });
  f.setState(state);
}
