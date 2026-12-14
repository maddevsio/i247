import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { configurationPath, mergePaths } from './plan-paths.ts';

export type CiPlan = { reason: string; selective: boolean; files: string[]; behindMain?: boolean };
type Rules = { documentation: string[]; adr: string[] };
type Execute = (command: string, args: string[]) => { status: number | null; stdout: string; error?: Error };
type Run = (command: string, args: string[]) => string;

const sha = /^[a-f0-9]{40}$/;

export function mergePlanIdentity(env: NodeJS.ProcessEnv) {
  return { pr: env.CANDIDATE_PR!, head: env.EXPECTED_SHA!, base: env.EXPECTED_BASE!, merge: env.EXPECTED_MERGE! };
}

/** Unknown inputs and absent green base evidence always select every gate. */
export function classifyChanges(files: string[], green: boolean, rules: Rules, configuration = false, branch = 'main'): CiPlan {
  const full = (reason: string): CiPlan => ({ reason, selective: false, files });
  if (!green) return full(`base ${branch} has no verified green CI`);
  if (!files.length) return full('no changed paths');
  if (configuration && files.every(configurationPath)) return { reason: 'configuration', selective: true, files };
  const matches = (path: string, patterns: string[]) => patterns.some(pattern => pattern.endsWith('/') ? path.startsWith(pattern) : path === pattern);
  if (files.some(path => !path.endsWith('.md') || !matches(path, [...rules.documentation, ...rules.adr]))) return full('code, configuration or unclassified paths');
  return { reason: files.some(path => matches(path, rules.adr)) ? 'adr' : 'documentation', selective: true, files };
}

function mergeChanges(env: NodeJS.ProcessEnv, run: Run): string[] {
  const { pr, head, base, merge } = mergePlanIdentity(env);
  if (!/^[1-9][0-9]*$/.test(pr) || ![head, base, merge].every(value => sha.test(value))
    || run('git', ['show', '-s', '--format=%H%n%P', 'HEAD']).trim() !== `${merge}\n${base} ${head}`) throw new Error('Invalid merge identity');
  return mergePaths(run('git', ['diff', '--raw', '--no-abbrev', '--no-renames', '--no-ext-diff', '--ignore-submodules=none', '-z', base, merge]));
}

function greenBase(env: NodeJS.ProcessEnv, base: string, run: Run, branch = 'main') {
  const repository = env.GITHUB_REPOSITORY || run('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).trim();
  const runs = JSON.parse(run('gh', ['api', `repos/${repository}/actions/workflows/check.yml/runs?branch=${encodeURIComponent(branch)}&event=push&head_sha=${base}&status=success&per_page=100`])) as { workflow_runs: Array<{ head_sha: string; conclusion: string; event: string; head_branch: string }> };
  return runs.workflow_runs.some(item =>
    item.head_sha === base && item.conclusion === 'success' && item.event === 'push' && item.head_branch === branch);
}

function mergePlanBranch(env: NodeJS.ProcessEnv) {
  return env.GITHUB_REF_NAME || 'main';
}

/** Shared by hosted planning and quick, including local tracked/untracked changes. */
export function computeCiPlan(env: NodeJS.ProcessEnv, local = false,
  execute: Execute = (command, args) => spawnSync(command, args, { encoding: 'utf8', timeout: 30000 }),
  rules = () => JSON.parse(readFileSync('.ci-plan.json', 'utf8')) as Rules): CiPlan {
  let changed: string[] = [];
  const run = (command: string, args: string[]) => {
    const result = execute(command, args);
    if (result.status !== 0 || result.error) throw new Error('plan observation failed');
    return result.stdout;
  };
  try {
    if (env.EXPECTED_MERGE) {
      changed = mergeChanges(env, run);
      const branch = mergePlanBranch(env);
      return classifyChanges(changed, greenBase(env, env.EXPECTED_BASE!, run, branch), rules(), true, branch);
    }
    if (env.GITHUB_EVENT_NAME === 'push' && ['main', 'dev'].some(branch => branch === env.GITHUB_REF_NAME)) return { reason: `push to ${env.GITHUB_REF_NAME}`, selective: false, files: [] };
    if (env.CANDIDATE_BATCH) return { reason: 'batch candidate', selective: false, files: [] };
    const base = run('git', ['merge-base', 'HEAD', 'origin/main']).trim();
    if (!sha.test(base)) throw new Error('invalid merge base');
    const files = run('git', ['diff', '--name-only', '--no-renames', '-z', base, ...(local ? [] : ['HEAD'])]);
    const untracked = local ? run('git', ['ls-files', '--others', '--exclude-standard', '-z']) : '';
    changed = [...new Set((files + '\0' + untracked).split('\0').filter(Boolean))];
    const green = greenBase(env, base, run);
    const ancestry = execute('git', ['merge-base', '--is-ancestor', 'origin/main', 'HEAD']);
    if (ancestry.status !== 0 && ancestry.status !== 1) throw new Error('main ancestry unavailable');
    return { ...classifyChanges(changed, green, rules()), behindMain: ancestry.status === 1 };
  } catch { return { reason: 'plan unavailable', selective: false, files: changed }; }
}

export function selectedPhase(plan: CiPlan, phase: string): boolean {
  if (phase === 'conformance' && plan.behindMain) return false;
  if (plan.reason === 'configuration') return ['identity', 'plan', 'install', 'configuration'].includes(phase);
  return !plan.selective || !['configuration', 'typecheck', 'lint', 'duplicates', 'deadcode', 'healthgate', 'tests', 'build', 'smoke', 'launcher', 'conformance'].includes(phase);
}
