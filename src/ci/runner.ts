import { abbreviateCommitSha } from '../model/git-identity.ts';
import { appendFileSync, existsSync, readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkBrief, checkMarkdown, parseCheckResult } from '../quality/check-result.ts';
import type { CheckResult } from '../quality/check-result.ts';
import { executeStages, collectMetrics, persistCheck, boundedDiagnostic, checkProcessOptions } from '../quality/check-execution.ts';
import { markdownCodeBlock } from '../quality/check-markdown.ts';
import { configurationPaths } from './plan-paths.ts';
import { verifiedMergePlan } from './plan-evidence.ts';
import { verifyCandidate } from './ci-identity.ts';
import { integrateBranchEvidence } from './parallel-evidence.ts';

/** Phase adapter keeps cache/install policy in the workflow; all phases share one report. */
export function runCiPhase(phase: string, env = process.env, script = () => (JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: { check: string } }).scripts.check): boolean {
  const directory = env.RUNNER_TEMP!;
  mkdirSync(directory, { recursive: true });
  const reportPath = join(directory, 'ci-result.json');
  const base: CheckResult = { version: 1, sha: env.EXPECTED_MERGE || env.GITHUB_SHA!, run: env.GITHUB_RUN_ID!, attempt: env.GITHUB_RUN_ATTEMPT!,
    expected_stages: expectedStages(script(), env), ref: env.GITHUB_REF_NAME!, pr: '', stages: [],
    links: [`https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}/attempts/${env.GITHUB_RUN_ATTEMPT}`] };
  const result = readPhaseResult(phase, reportPath, base);
  const persist = (value: CheckResult) => persistCheck(reportPath, value);
  if (phase === 'identity') return verifyCiIdentity(result, env, persist);
  if (plannedSkip(result, phase) && phase !== 'organisation') return true;
  if (phase === 'health-summary') return summarizeHealth(result, env);
  if (phase === 'smoke') {
    const stage = smokeEvidence(result, directory);
    result.stages.push(stage);
    persist(result);
    return stage.status === 'passed';
  }
  if (phase === 'branch-metrics') {
    collectMetrics(result, directory);
    persist(result);
    return true;
  }
  if (phase === 'summary') return summarizeCheck(result, script(), env, persist);
  // A candidate can run on the previous main workflow, which still calls this phase.
  if (phase === 'typecheck' && !result.expected_stages.includes(phase)) return true;
  const commands = phaseCommands(phase, script(), directory, result.expected_stages)
    .filter(command => !plannedSkip(result, command.name));
  return executeStages(result, commands, persist, (command, args) => observeCommand(command, args, env));
}

function readPhaseResult(phase: string, path: string, base: CheckResult): CheckResult {
  if (phase === 'identity') return base;
  try {
    return parseCheckResult(JSON.parse(readFileSync(path, 'utf8')), base) ?? base;
  } catch {
    return base;
  }
}

function readParallelEvidence(entry: CheckResult, env: NodeJS.ProcessEnv): CheckResult {
  if (!env.I247_PARALLEL_REPORT_DIR) return entry;
  let result = entry;
  for (const branch of ['tests', 'conformance'] as const) {
    try {
      const file = join(env.I247_PARALLEL_REPORT_DIR, branch, 'ci-result.json');
      const evidence: unknown = JSON.parse(readFileSync(file, 'utf8'));
      result = integrateBranchEvidence(result, branch, evidence) ?? result;
    } catch { /* The summary marks missing required evidence as unknown. */ }
  }
  return result;
}

function summarizeCheck(result: CheckResult, script: string, env: NodeJS.ProcessEnv, persist: (value: CheckResult) => void) {
  const workflow = [...readFileSync('.github/workflows/check.yml', 'utf8').matchAll(/\bmake ci-check PHASE=([a-z-]+)/g)]
    .map(match => match[1]).filter((name, index, all) => !['summary', 'health-summary', 'branch-metrics'].includes(name)
      && (name !== 'identity' || all.indexOf(name) === index));
  const gates = gateCommands(script);
  const phases = ['identity', 'plan', 'install', ...gates, 'smoke', 'launcher', 'conformance'];
  if (JSON.stringify(workflow) !== JSON.stringify(phases)) throw new Error('Workflow gate stages do not match CI summary stages');
  const expected = ['identity', 'plan', 'install', 'configuration', ...gates, 'smoke', 'launcher', 'conformance'];
  const reportMatchesWorkflow = JSON.stringify(result.expected_stages) === JSON.stringify(expected);
  if (!env.I247_PARALLEL_REPORT_DIR) collectMetrics(result, env.RUNNER_TEMP!);
  result = readParallelEvidence(result, env);
  result.expected_stages = expected;
  for (const name of result.expected_stages) {
    if (!result.stages.some(stage => stage.name === name)) result.stages.push({ name, status: 'unknown', duration_ms: null, diagnostic: null, metrics: {} });
  }
  result.stages.sort((a, b) => expected.indexOf(a.name) - expected.indexOf(b.name));
  if (result.stages.some(stage => !expected.includes(stage.name))) throw new Error('Unexpected CI summary stage');
  const verified = env.EXPECTED_MERGE
    ? reportMatchesWorkflow && verifiedMergePlan(result, env, expected)
    : !env.I247_PARALLEL_REPORT_DIR || checkBrief(result).status === 'success';
  if (!verified && !result.stages.some(stage => stage.status === 'failed')) {
    const plan = result.stages.find(stage => stage.name === 'plan')!;
    plan.status = 'failed';
    plan.diagnostic = 'Required check plan evidence is incomplete or incompatible with the exact merge';
  }
  persist(result);
  appendFileSync(env.GITHUB_STEP_SUMMARY!, ciSummary(result, env));
  return verified;
}

function smokeEvidence(result: CheckResult, directory: string): CheckResult['stages'][number] {
  const failed = { name: 'smoke', status: 'failed', duration_ms: null,
    diagnostic: 'Passing built CLI smoke evidence missing from the current full test suite', metrics: {} } as const;
  if (!result.stages.some(stage => stage.name === 'tests' && stage.status === 'passed')) return failed;
  try {
    const report = JSON.parse(readFileSync(join(directory, 'tests.json'), 'utf8')) as { testResults: Array<{ name: string; assertionResults?: Array<{ status: string }> }> };
    const suite = report.testResults.find((test: { name: string }) => test.name === resolve('tests/main.black-box-smoke.isolated.test.ts'));
    const assertions = suite?.assertionResults;
    if (assertions?.length && assertions.every((test: { status: string }) => test.status === 'passed')) {
      return { ...failed, status: 'passed', diagnostic: 'Executed in the full test suite', metrics: { source: 'full test suite', tests: assertions.length } };
    }
  } catch { /* Missing or malformed test reports cannot certify the smoke. */ }
  return failed;
}

function healthDirectory(env: NodeJS.ProcessEnv) {
  return join(env.RUNNER_TEMP!, `i247-health-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}`);
}

function observeCommand(command: string, args: string[], env: NodeJS.ProcessEnv) {
  if (args[0] === 'test') rmSync(join(env.RUNNER_TEMP!, 'tests.json'), { force: true });
  const health = command === 'npm' && args[0] === 'run' && ['healthgate', 'health'].includes(args[1]);
  const directory = healthDirectory(env);
  const log = join(directory, 'health.log');
  const commandEnv: NodeJS.ProcessEnv = { ...env, TEST_PROGRESS_SUMMARY: env.GITHUB_STEP_SUMMARY, GITHUB_STEP_SUMMARY: '' };
  if (health) {
    mkdirSync(directory, { recursive: true });
    // An empty log records that the command was reached even if it is interrupted.
    writeFileSync(log, '');
    commandEnv.I247_HEALTH_DIRECTORY = directory;
  }
  const observed = spawnSync(command, args, { ...checkProcessOptions, env: commandEnv });
  const output = `${observed.stdout ?? ''}${observed.stderr ?? ''}`;
  process.stdout.write(output);
  appendFileSync(join(env.RUNNER_TEMP!, 'check.log'), output);
  if (health) writeFileSync(log, output);
  return observed;
}

function summarizeHealth(result: CheckResult, env: NodeJS.ProcessEnv): boolean {
  const log = join(healthDirectory(env), 'health.log');
  let passed = true;
  if (!existsSync(log)) {
    if (!result.stages.some(stage => stage.name === 'install' && stage.status === 'passed') || plannedSkip(result, 'healthgate')) return true;
    const observed = observeCommand('npm', ['run', 'health'], env);
    passed = observed.status === 0 && !observed.error;
  }
  const output = readFileSync(log, 'utf8');
  if (output.trim()) appendFileSync(env.GITHUB_STEP_SUMMARY!, ['\n## Source health and complexity (report only)', '',
    'Health and the dead-code gate share the repository scope and .jscpd.json; the detailed complexity ranking scans src. See docs/code-quality.md.', '',
    '<details><summary>jscpd report</summary>', '', markdownCodeBlock(output), '</details>', ''].join('\n'));
  return passed;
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

function phaseCommands(phase: string, script: string, directory: string, expected: string[]) {
  // oxlint-disable-next-line unicorn-js/no-declarations-before-early-exit -- Validate the gate script before dispatching any phase.
  const gates = gateCommands(script);
  if (!['gates', 'launcher', ...expected.filter(name => !['identity', 'plan'].includes(name))].includes(phase)) throw new Error('Unknown CI phase');
  if (phase === 'launcher') return [{ name: phase, command: process.execPath, args: ['tests/fixtures/launcher/package-smoke.mjs'] }];
  if (phase === 'conformance') return [{ name: phase, command: 'npm', args: ['run', 'conformance'] }];
  if (phase === 'gates' || phase === gates[0]) {
    for (const path of ['coverage/coverage-summary.json', 'dist/code-quality/duplicates/jscpd-report.json', 'dist/code-quality/deadcode/basta-report.json']) rmSync(path, { force: true });
  }
  if (phase === 'install') return [{ name: 'install', command: 'npm', args: ['ci'] }];
  const commands = gates.filter(name => phase === 'gates' || name === phase).map(name => ({
    name, command: 'npm', args: name === 'tests' ? ['test', '--', '--reporter=default', '--reporter=./tools/test-progress/reporter.ts', '--reporter=json', `--outputFile.json=${directory}/tests.json`] : ['run', name],
  }));
  // The workflow starts from main and executes this adapter from the tested merge.
  if ((phase === 'organisation' || phase === 'gates') && expected.includes('configuration')) {
    commands.unshift({ name: 'configuration', command: process.execPath, args: ['--import', 'tsx', '--input-type=module', '-e',
      `import { readTrackedConfig } from './src/config/tracked-config.ts'; for (const file of process.argv.slice(1)) readTrackedConfig(file);`, ...configurationPaths] });
  }
  return commands;
}

function plannedSkip(result: CheckResult, name: string): boolean {
  return result.stages.some(stage => stage.name === name && stage.status === 'skipped' && !!stage.diagnostic?.startsWith('skipped: '));
}

function ciSummary(result: CheckResult, env: NodeJS.ProcessEnv): string {
  const brief = checkBrief(result);
  if (env.CANDIDATE_BATCH) brief.identity = `Batch PR ${env.CANDIDATE_BATCH} · ${abbreviateCommitSha(result.sha)}`;
  return checkMarkdown(brief)
    + '\nDurations are measured stage execution times; — means unavailable. Unknown stages do not establish a passing result.\n';
}
