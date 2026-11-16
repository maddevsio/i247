import { appendFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkBrief, checkMarkdown, parseCheckResult } from '../quality/check-result.ts';
import type { CheckResult } from '../quality/check-result.ts';
import { executeStages, collectMetrics, persistCheck, boundedDiagnostic } from '../quality/check-execution.ts';
import { markdownCodeBlock } from '../quality/check-markdown.ts';
import { verifyCandidate } from './ci-identity.ts';

/** Phase adapter keeps cache/install policy in the workflow; all phases share one report. */
export function runCiPhase(phase: string, env = process.env, script = () => JSON.parse(readFileSync('package.json', 'utf8')).scripts.check as string): boolean {
  const directory = env.RUNNER_TEMP!;
  mkdirSync(directory, { recursive: true });
  if (phase === 'health-summary') {
    const output = readFileSync(join(directory, 'health.log'), 'utf8');
    appendFileSync(env.GITHUB_STEP_SUMMARY!, ['\n## Source health and complexity (report only)', '',
      'Health and the dead-code gate share the repository scope and .jscpd.json; the detailed complexity ranking scans src. See docs/code-quality.md.', '',
      '<details><summary>jscpd report</summary>', '', markdownCodeBlock(output), '</details>', ''].join('\n'));
    return true;
  }
  const reportPath = join(directory, 'ci-result.json');
  const base: CheckResult = { version: 1, sha: env.EXPECTED_MERGE || env.GITHUB_SHA!, run: env.GITHUB_RUN_ID!, attempt: env.GITHUB_RUN_ATTEMPT!,
    expected_stages: expectedStages(script(), env), ref: env.GITHUB_REF_NAME!, pr: '', stages: [],
    links: [`https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}/attempts/${env.GITHUB_RUN_ATTEMPT}`] };
  let result = base;
  if (phase !== 'identity') {
    try { result = parseCheckResult(JSON.parse(readFileSync(reportPath, 'utf8')), base) ?? base; } catch { /* Early failure: explicit unknowns below. */ }
  }
  const persist = (value: CheckResult) => persistCheck(reportPath, value);
  if (phase === 'identity') return verifyCiIdentity(result, env, persist);
  if (plannedSkip(result, phase)) return true;
  if (phase === 'summary') {
    const workflow = [...readFileSync('.github/workflows/check.yml', 'utf8').matchAll(/\bmake ci-check PHASE=([a-z-]+)/g)]
      .map(match => match[1]).filter(name => !['summary', 'health-summary'].includes(name));
    const expected = ['identity', 'plan', 'install', ...gateCommands(script()), 'smoke', 'launcher', 'conformance'];
    if (JSON.stringify(workflow) !== JSON.stringify(expected)) throw new Error('Workflow gate stages do not match CI summary stages');
    result.expected_stages = expected;
    for (const name of result.expected_stages) {
      if (!result.stages.some(stage => stage.name === name)) result.stages.push({ name, status: 'unknown', duration_ms: null, diagnostic: null, metrics: {} });
    }
    result.stages.sort((a, b) => result.expected_stages.indexOf(a.name) - result.expected_stages.indexOf(b.name));
    if (result.stages.some(stage => !result.expected_stages.includes(stage.name))) throw new Error('Unexpected CI summary stage');
    collectMetrics(result, directory);
    persist(result);
    appendFileSync(env.GITHUB_STEP_SUMMARY!, ciSummary(result, env));
    return true;
  }
  const commands = phaseCommands(phase, script(), directory, result.expected_stages.includes('conformance'))
    .filter(command => !plannedSkip(result, command.name));
  return executeStages(result, commands, persist, (command, args) => {
    const observed = spawnSync(command, args, { encoding: 'utf8', timeout: 1200000, maxBuffer: 16 * 1024 * 1024,
      env: { ...env, TEST_PROGRESS_SUMMARY: env.GITHUB_STEP_SUMMARY, GITHUB_STEP_SUMMARY: '' } });
    const output = `${observed.stdout ?? ''}${observed.stderr ?? ''}`;
    process.stdout.write(output);
    appendFileSync(join(directory, 'check.log'), output);
    return observed;
  });
}

function expectedStages(script: string, env: NodeJS.ProcessEnv): string[] {
  const stages = ['identity', 'install', ...gateCommands(script)];
  if (env.EXPECTED_MERGE || env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF_NAME === 'main') stages.push('conformance');
  return stages;
}

function gateCommands(script: string): string[] {
  return script.split(' && ').map(command => {
    if (command === 'npm test') return 'tests';
    const match = /^npm run ([a-z]+)$/.exec(command);
    if (!match) throw new Error('Unsupported check command');
    return match[1];
  });
}

function verifyCiIdentity(result: CheckResult, env: NodeJS.ProcessEnv, persist: (value: CheckResult) => void): boolean {
  const start = Date.now();
  let diagnostic: string | null = null;
  try {
    const git = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
    verifyCandidate(env, git.stdout.trim());
    result.pr = env.CANDIDATE_PR ?? '';
  } catch (error) { diagnostic = boundedDiagnostic(String(error)); }
  if (diagnostic) process.stderr.write(`CI identity failed: ${diagnostic}\n`);
  result.stages.push({ name: 'identity', status: diagnostic ? 'failed' : 'passed', diagnostic, duration_ms: Date.now() - start, metrics: {} });
  persist(result);
  return diagnostic === null;
}

function phaseCommands(phase: string, script: string, directory: string, conformance: boolean) {
  const gates = gateCommands(script);
  if (!['install', 'gates', 'smoke', 'launcher', ...gates, ...(conformance ? ['conformance'] : [])].includes(phase)) throw new Error('Unknown CI phase');
  if (phase === 'launcher') return [{ name: phase, command: process.execPath, args: ['tests/fixtures/launcher/package-smoke.mjs'] }];
  if (phase === 'smoke') return [{ name: phase, command: 'npm', args: ['exec', '--', 'vitest', 'run', 'tests/main.black-box-smoke.test.ts', '--coverage=false'] }];
  if (phase === 'conformance') return [{ name: phase, command: 'npm', args: ['run', 'conformance'] }];
  if (phase === 'gates' || phase === gates[0]) {
    for (const path of ['coverage/coverage-summary.json', join(directory, 'tests.json'), 'dist/code-quality/duplicates/jscpd-report.json', 'dist/code-quality/deadcode/basta-report.json']) rmSync(path, { force: true });
  }
  return phase === 'install' ? [{ name: 'install', command: 'npm', args: ['ci'] }] : gates.filter(name => phase === 'gates' || name === phase).map(name => ({
    name, command: 'npm', args: name === 'tests' ? ['test', '--', '--reporter=default', '--reporter=./src/test-progress/reporter.ts', '--reporter=json', `--outputFile.json=${directory}/tests.json`] : ['run', name],
  }));
}

function plannedSkip(result: CheckResult, name: string): boolean {
  return result.stages.some(stage => stage.name === name && stage.status === 'skipped' && !!stage.diagnostic?.startsWith('skipped: '));
}

function ciSummary(result: CheckResult, env: NodeJS.ProcessEnv): string {
  const brief = checkBrief(result);
  if (env.CANDIDATE_BATCH) brief.identity = `Batch PR ${env.CANDIDATE_BATCH} · ${result.sha.slice(0, 7)}`;
  return checkMarkdown(brief)
    + '\nDurations are measured stage execution times; — means unavailable. Unknown stages do not establish a passing result.\n';
}
