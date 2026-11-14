import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { managedSection } from '../cli/markdown-source.ts';

type Execute = (command: string, args: string[]) => { status: number | null; stdout: string };
type Verification = { pr: number; head: string; expectedBase: string; testedMerge: string; mergeCommit: string;
  status: string; actualTree: string; testedTree: string };

/** Reuse delivery's recorded comparison; unavailable evidence selects the ordinary full run. */
export function mainPushEvidence(env: NodeJS.ProcessEnv, execute: Execute = (command, args) =>
  spawnSync(command, args, { encoding: 'utf8', timeout: 5000, maxBuffer: 4194304 })): string | null {
  if (env.GITHUB_EVENT_NAME !== 'push' || env.GITHUB_REF_NAME !== 'main') return null;
  try {
    const run = (command: string, args: string[]) => {
      const result = execute(command, args);
      if (result.status !== 0) throw new Error('Main push evidence unavailable');
      return result.stdout.trim();
    };
    const api = (path: string) => JSON.parse(run('gh', ['api', path]));
    const root = `repos/${env.GITHUB_REPOSITORY}`;
    const tree = run('git', ['show', '-s', '--format=%T', env.GITHUB_SHA!]);
    const pulls = api(`${root}/commits/${env.GITHUB_SHA}/pulls`);
    for (const pull of pulls) {
      if (pull.merge_commit_sha !== env.GITHUB_SHA || !pull.merged_at) continue;
      // PR publishers retain the canonical closing reference in their Summary.
      const issue = /Closes #(\d+)\b/.exec(pull.body)?.[1];
      if (!issue) continue;
      const body = api(`${root}/issues/${issue}`).body;
      const evidence = recordedVerification(body);
      if (!matchesDelivery(evidence, pull.number, env.GITHUB_SHA!, tree)) continue;
      const runs = api(`${root}/actions/workflows/check.yml/runs?event=workflow_dispatch&status=success&per_page=100`).workflow_runs;
      const title = `PR #${evidence.pr} · merge ${evidence.testedMerge.slice(0, 7)} · head ${evidence.head.slice(0, 7)} · base ${evidence.expectedBase.slice(0, 7)} · Checks`;
      for (const candidate of runs.filter((item: { display_title: string; conclusion: string }) => item.display_title === title && item.conclusion === 'success')) {
        const jobs = api(`${root}/actions/runs/${candidate.id}/attempts/${candidate.run_attempt}/jobs`).jobs;
        const claim = `Verify candidate identity · PR #${evidence.pr} · merge ${evidence.testedMerge} · head ${evidence.head} · base ${evidence.expectedBase} · Checks`;
        if (jobs.some((job: { name: string; conclusion: string; steps: { name: string; conclusion: string }[] }) =>
          job.name === 'check' && job.conclusion === 'success' && job.steps.some(step => step.name === claim && step.conclusion === 'success'))) {
          return `https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${candidate.id}/attempts/${candidate.run_attempt}`;
        }
      }
    }
  } catch { /* Missing, malformed or inaccessible evidence keeps full verification. */ }
  return null;
}

function matchesDelivery(value: Verification | undefined, pr: number, commit: string, tree: string): value is Verification {
  if (!value || value.status !== 'matched' || value.pr !== pr || value.mergeCommit !== commit) return false;
  if (![tree, value.head, value.expectedBase, value.testedMerge].every(sha => /^[a-f0-9]{40}$/.test(sha))) return false;
  return value.actualTree === tree && value.testedTree === tree;
}

export function runMainPush(env: NodeJS.ProcessEnv): boolean {
  const link = mainPushEvidence(env);
  appendFileSync(env.GITHUB_OUTPUT!, `shortpass=${link !== null}\n`);
  if (link) appendFileSync(env.GITHUB_STEP_SUMMARY!, `## Delivered tree verified\n\nFull checks passed for this exact tree: [merge-result run](${link}).\n`);
  return true;
}

function recordedVerification(body: string): Verification | undefined {
  const section = managedSection(body, '<!-- project-24-7:metadata:start -->', '<!-- project-24-7:metadata:end -->');
  const json = /```json\n([\s\S]*?)\n```/.exec(section?.content ?? '');
  return json ? JSON.parse(json[1]).deliveryVerification : undefined;
}
