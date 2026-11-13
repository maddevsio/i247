import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

export type CiPlan = { reason: string; selective: boolean; files: string[]; behindMain?: boolean };
type Rules = { documentation: string[]; adr: string[] };
type Execute = (command: string, args: string[]) => { status: number | null; stdout: string };

/** Unknown inputs and absent green base evidence always select every gate. */
export function classifyChanges(files: string[], green: boolean, rules: Rules): CiPlan {
  const full = (reason: string): CiPlan => ({ reason, selective: false, files });
  if (!green) return full('base main has no verified green CI');
  if (!files.length) return full('no changed paths');
  const matches = (path: string, patterns: string[]) => patterns.some(pattern => pattern.endsWith('/') ? path.startsWith(pattern) : path === pattern);
  if (files.some(path => !path.endsWith('.md') || !matches(path, [...rules.documentation, ...rules.adr]))) return full('code, configuration or unclassified paths');
  return { reason: files.some(path => matches(path, rules.adr)) ? 'adr' : 'documentation', selective: true, files };
}

/** Shared by hosted planning and quick, including local tracked/untracked changes. */
export function computeCiPlan(env: NodeJS.ProcessEnv, local = false,
  execute: Execute = (command, args) => spawnSync(command, args, { encoding: 'utf8', timeout: 30000 }),
  rules = () => JSON.parse(readFileSync('.ci-plan.json', 'utf8')) as Rules): CiPlan {
  let changed: string[] = [];
  try {
    if (env.EXPECTED_MERGE) return { reason: 'merge-result candidate', selective: false, files: [] };
    if (env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF_NAME === 'main') return { reason: 'push to main', selective: false, files: [] };
    const run = (command: string, args: string[]) => {
      const result = execute(command, args);
      if (result.status !== 0) throw new Error('plan observation failed');
      return result.stdout;
    };
    const base = run('git', ['merge-base', 'HEAD', 'origin/main']).trim();
    if (!/^[a-f0-9]{40}$/.test(base)) throw new Error('invalid merge base');
    const files = run('git', ['diff', '--name-only', '--no-renames', '-z', base, ...(local ? [] : ['HEAD'])]);
    const untracked = local ? run('git', ['ls-files', '--others', '--exclude-standard', '-z']) : '';
    changed = [...new Set((files + '\0' + untracked).split('\0').filter(Boolean))];
    const repository = env.GITHUB_REPOSITORY || run('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).trim();
    const runs = JSON.parse(run('gh', ['api', `repos/${repository}/actions/workflows/check.yml/runs?branch=main&event=push&head_sha=${base}&status=success&per_page=100`]));
    const green = runs.workflow_runs.some((item: { head_sha: string; conclusion: string; event: string; head_branch: string }) =>
      item.head_sha === base && item.conclusion === 'success' && item.event === 'push' && item.head_branch === 'main');
    const ancestry = execute('git', ['merge-base', '--is-ancestor', 'origin/main', 'HEAD']);
    if (ancestry.status !== 0 && ancestry.status !== 1) throw new Error('main ancestry unavailable');
    return { ...classifyChanges(changed, green, rules()), behindMain: ancestry.status === 1 };
  } catch { return { reason: 'plan unavailable', selective: false, files: changed }; }
}

export function selectedPhase(plan: CiPlan, phase: string): boolean {
  if (phase === 'conformance' && plan.behindMain) return false;
  return !plan.selective || !['typecheck', 'lint', 'duplicates', 'deadcode', 'healthgate', 'tests', 'build', 'smoke', 'launcher', 'conformance'].includes(phase);
}
