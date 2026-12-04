import { graphqlMergeability } from './board-graphql-fixture.js';
import { nativeCiEvidence } from './fixture.js';
import type { githubFixture } from './github-fixture.js';
const page = <T>(nodes: T[]) => ({ nodes, pageInfo: { hasNextPage: false } });

export function snapshotFixture(f: Pick<ReturnType<typeof githubFixture>, 'pull' | 'issues' | 'checks' | 'reviews'>, issue = 8) {
  const p = f.pull;
  const evidence = nativeCiEvidence();
  const run = evidence.run;
  const suites = page([{ app: { slug: 'github-actions' }, status: run.status.toUpperCase(), conclusion: run.conclusion.toUpperCase(),
    createdAt: run.created_at, updatedAt: run.updated_at,
    workflowRun: { displayTitle: 'Head checks', url: run.html_url, event: run.event.toUpperCase(), runAttempt: run.run_attempt, createdAt: run.created_at, updatedAt: run.updated_at, file: { path: run.path }, workflow: { name: 'CI' } },
    checkRuns: page(f.checks.map(c => ({ steps: undefined as { nodes: { name: string }[]; pageInfo: { hasNextPage: boolean } } | undefined, url: c.html_url, name: c.name, status: c.status.toUpperCase(), conclusion: c.conclusion.toUpperCase(),
      startedAt: evidence.jobs[0].started_at, completedAt: evidence.jobs[0].completed_at, detailsUrl: evidence.jobs[0].html_url }))),
  }]);
  const i = f.issues.get(issue)!;
  return { viewer: { login: 'blitz-1306' }, repository: {
    issue: { number: i.number, body: i.body, url: i.html_url }, refs: page([]), defaultBranchRef: { name: p.base.ref, target: { oid: p.base.sha, checkSuites: page([]) }, compare: { behindBy: 0, headTarget: { oid: p.head.sha } } },
    pullRequest: { id: 'PR17', number: p.number, body: p.body, url: p.html_url, state: p.state.toUpperCase(), isDraft: p.draft, merged: p.merged,
      files: page([]), potentialMergeCommit: null, mergeCommit: p.merge_commit_sha ? { oid: p.merge_commit_sha } : null, headRefOid: p.head.sha, headRefName: p.head.ref, baseRefOid: p.base.sha, baseRefName: p.base.ref,
      author: p.user, mergeable: graphqlMergeability(p.mergeable), mergeStateStatus: p.mergeable_state.toUpperCase(),
      labels: page(p.labels), headRepository: { nameWithOwner: p.head.repo.full_name },
      reviews: page(f.reviews.map((value: unknown) => { const r = value as { id: number; state: string; user: { login: string }; commit_id: string; html_url: string }; return { url: r.html_url, state: r.state, author: r.user, commit: { oid: r.commit_id } }; })),
      commits: page([{ commit: { oid: p.head.sha, checkSuites: suites } }]),
    },
  }, rateLimit: { cost: 1 } };
}
