import syntheticRun from './workflow-run-synthetic.json' with { type: 'json' };
import * as child from 'node:child_process';
import { vi } from 'vitest';
import { githubFixture } from './github-fixture.js';
import { nativeCiEvidence, mergeCheckSteps } from './ci-evidence.js';
import { snapshotFixture } from './delivery-snapshot-fixture.js';
import * as delivery from '../../src/delivery/github-delivery-snapshot.js';
import * as observation from '../../src/pr/observation.js';
import { mergeResultTitle } from '../../src/ci/merge-result.js';
import { mergeResultRef } from '../../src/delivery/merge-result.js';

const page = <T>(nodes: T[]) => ({ nodes, pageInfo: { hasNextPage: false } });
export const retainedMerge = 'd'.repeat(40);
export function prepareConcurrent(onBase = false, short = true) {
  const f = githubFixture();
  f.pull.base.sha = 'b'.repeat(40);
  f.config.githubReadiness!.delivery = { freshness: 'merge-result' };
  f.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'CI', requiredForDelivery: true });
  f.boardCiSpy.mockRestore();
  const data = snapshotFixture(f), pull = data.repository.pullRequest;
  // Real GitHub shape: custom refs are invisible and the potential merge can have an old base.
  Object.assign(pull, { potentialMergeCommit: { oid: 'c'.repeat(40), parents: page([{ oid: 'e'.repeat(40) }, { oid: f.pull.head.sha }]) } });
  const suites = pull.commits.nodes[0].commit.checkSuites;
  // Preserve the workflow response shape and bind its run identity to the test candidate.
  Object.assign(suites.nodes[0].workflowRun, structuredClone(syntheticRun.workflowRun), { displayTitle: mergeResultTitle('17', retainedMerge, f.pull.head.sha, f.pull.base.sha, short), url: 'https://github.com/example/fixture-repo/actions/runs/42' });
  if (onBase) { Object.assign(data.repository.defaultBranchRef.target, { checkSuites: suites }); pull.commits.nodes[0].commit.checkSuites = page([]); }
  const evidence = nativeCiEvidence();
  const name = `Verify candidate identity · ${mergeResultTitle('17', retainedMerge, f.pull.head.sha, f.pull.base.sha, false)}`;
  if (short) Object.assign(suites.nodes[0].checkRuns.nodes[0], { steps: page([{ name }]) });
  const steps = [...(short ? [{ name, status: 'completed', conclusion: 'success' }] : []), ...mergeCheckSteps()];
  Object.assign(evidence.jobs[0], { steps });
  if (onBase) evidence.jobs[0].head_sha = f.pull.base.sha;
  const replies = [
    { status: 0, stderr: '', stdout: JSON.stringify([{ ref: mergeResultRef({ pr: 17, head: f.pull.head.sha, base: f.pull.base.sha }), object: { sha: retainedMerge } }]) },
    { status: 0, stderr: '', stdout: JSON.stringify({ sha: retainedMerge, parents: [{ sha: f.pull.base.sha }, { sha: f.pull.head.sha }] }) },
    { status: 0, stderr: '', stdout: JSON.stringify({ total_count: 1, jobs: evidence.jobs }) },
  ];
  let rounds = 0;
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (command === process.execPath) { rounds++; return JSON.stringify(replies); }
    if (args?.[1] === 'graphql') { rounds++; return JSON.stringify({ data }); }
    return transport(command, args, options);
  });
  const settings = () => observation.readinessForIssue(f.config.githubReadiness!, 8);
  return { f, data, replies, settings, rounds: () => rounds, snapshot: () => delivery.githubDeliverySnapshot(settings(), 17) };
}

