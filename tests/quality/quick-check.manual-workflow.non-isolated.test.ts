import { spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { join } from 'node:path';
import { parse } from 'yaml';
import { expect, it } from 'vitest';
import { z } from 'zod';

const stepSchema = z.looseObject({
  name: z.string().optional(), id: z.string().optional(), if: z.string().optional(),
  uses: z.string().optional(), run: z.string().optional(),
  with: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  env: z.record(z.string(), z.string()).optional(),
});
const checkJobSchema = z.looseObject({
  'runs-on': z.string(), 'timeout-minutes': z.number(), steps: z.array(stepSchema),
  outputs: z.record(z.string(), z.string()),
});
const coverageJobSchema = z.looseObject({
  needs: z.string(), if: z.string(), 'runs-on': z.string(), 'timeout-minutes': z.number(), 'continue-on-error': z.boolean(),
  permissions: z.record(z.string(), z.string()), steps: z.array(stepSchema),
});
const workflowSchema = z.object({
  env: z.record(z.string(), z.string()),
  jobs: z.strictObject({ entry: checkJobSchema, tests: z.looseObject({ needs: z.string(), if: z.string(), steps: z.array(stepSchema) }), conformance: z.looseObject({ needs: z.string(), if: z.string(), steps: z.array(stepSchema) }), check: checkJobSchema, 'coverage-report': coverageJobSchema, 'code-coverage': z.looseObject({ steps: z.array(stepSchema) }), 'coverage-upload-status': z.looseObject({ steps: z.array(stepSchema) }) }),
  on: z.looseObject({
    push: z.unknown(),
    workflow_dispatch: z.object({ inputs: z.record(z.string(), z.looseObject({ type: z.string() })) }),
  }),
  permissions: z.object({ actions: z.string(), contents: z.string() }),
  'run-name': z.string(),
  concurrency: z.object({ group: z.string(), 'cancel-in-progress': z.string() }),
});
const releaseSchema = z.object({ jobs: z.record(z.string(), z.object({ steps: z.array(stepSchema) })) });
const permissionMap = z.record(z.string(), z.string());
const permissionWorkflow = z.object({
  permissions: permissionMap.optional(),
  jobs: z.record(z.string(), z.object({ permissions: permissionMap.optional() })),
});
const coverageScope = 'code-quality';
const coverageException = '^unknown permission scope "code-quality"\\. all available permission scopes are ';
const workflowPath = '.github/workflows/check.yml';
const expectedActionlintConfig = { paths: { [workflowPath]: { ignore: [coverageException] } } };

function expectCoveragePermissionBoundary(workflowInput: unknown, actionlintConfig: unknown) {
  const candidate = permissionWorkflow.parse(workflowInput);
  const permissions = [['workflow', candidate.permissions] as const,
    ...Object.entries(candidate.jobs).map(([job, value]) => [job, value.permissions] as const)];
  const grants = permissions.flatMap(([job, map]) => map && Object.hasOwn(map, coverageScope)
    ? [{ job, value: map[coverageScope] }]
    : []);
  expect(grants).toEqual([{ job: 'code-coverage', value: 'write' }]);
  expect(actionlintConfig).toEqual(expectedActionlintConfig);
}

const workflowText = readFileSync(workflowPath, 'utf8');
const rawWorkflow: unknown = parse(workflowText);
const workflow = workflowSchema.parse(rawWorkflow);

function workflowExpression(expression: string, ...parameters: string[]) {
  return new Function(...parameters, `return ${expression}`) as (...args: unknown[]) => unknown;
}

it('keeps stable required job, explicit title inputs and one structured summary for full runs', () => {
  expect(workflow.jobs.check.name ?? 'check').toBe('check');
  expect(Object.keys(workflow.on)).toEqual(['push', 'workflow_dispatch']);
  expect(workflow.permissions.actions).toBe('read');
  expect(workflow.on.push).toEqual({ branches: ['main', 'dev'] });
  expect(workflow.on.workflow_dispatch.inputs.expected_sha).toMatchObject({ required: true, type: 'string' });
  expect(workflow['run-name']).not.toContain('github.sha');
  expect(workflow['run-name']).toContain('PR #{0}');
  const steps = workflow.jobs.entry.steps;
  expect(workflow.jobs.check['runs-on']).toBe("${{ fromJSON(github.event.repository.private == false && '[\"ubuntu-latest\"]' || inputs.runner_lane == 'candidate' && vars.CI_CANDIDATE_RUNS_ON || vars.CI_RUNS_ON || '[\"ubuntu-latest\"]') }}");
  expect(steps[0].with?.ref).toBe("${{ inputs.expected_merge && format('refs/pull/{0}/merge', inputs.candidate_pr) || github.sha }}");
  expect(workflow.on.workflow_dispatch.inputs.expected_merge.type).toBe('string');
  expect(workflow.on.workflow_dispatch.inputs.expected_base.type).toBe('string');
  expect(workflow.jobs.conformance.if).toContain("needs.entry.outputs.conformance == 'true'");
  expect(steps[0].with?.['fetch-depth']).toBe(0);
  expect(steps.find(step => step.name?.includes('Verify candidate identity'))?.run).toBe('make ci-check PHASE=identity');
  expect(steps.find(step => step.run === 'make ci-check PHASE=plan')).toMatchObject({ id: 'plan', run: 'make ci-check PHASE=plan' });
  const install = steps.find(step => step.name === 'Install locked dependencies')!;
  const gates = ['organisation', 'adr', 'lint', 'duplicates', 'deadcode', 'healthgate'];
  expect(steps.filter(step => gates.some(name => step.run === `make ci-check PHASE=${name}`)).map(step => step.run)).toEqual(gates.map(name => `make ci-check PHASE=${name}`));
  expect(install.if).toBe("steps.delivered.outputs.shortpass != 'true'");
  for (const name of gates) expect(steps.find(step => step.run === `make ci-check PHASE=${name}`)?.if).toBe(['organisation', 'adr'].includes(name) ? "steps.delivered.outputs.shortpass != 'true'" : "steps.delivered.outputs.shortpass != 'true' && (steps.plan.outputs.selective != 'true')");
  expect(workflow.jobs.tests.steps.find(step => step.run?.includes('make ci-check PHASE=tests'))!.env).toEqual({ VITEST_MAX_WORKERS: "${{ github.event.repository.private == false && '3' || '2' }}" });
  expect(install.run).toContain('NPM_CONFIG_CACHE="$CACHE_ROOT" NPM_CONFIG_PREFER_OFFLINE=true make ci-check PHASE=install');
  expect(install.run).not.toContain('npm ci --cache');
  expect(install.run?.match(/make ci-check PHASE=install/g)).toHaveLength(1);
  for (const name of gates) expect(steps.find(step => step.run === `make ci-check PHASE=${name}`)?.run).not.toContain('tee');
  for (const step of [install]) {
    expect(step.env?.NAPI_RS_FORCE_WASI).toBe('error');
    expect(step.run).toContain('set -euo pipefail');
  }
  expect(steps.findIndex(step => step.name?.includes('Verify candidate identity'))).toBeLessThan(steps.findIndex(step => step.id === 'local'));
  expect(steps.indexOf(install)).toBeLessThan(steps.findIndex(step => step.run === 'make ci-check PHASE=adr'));
  expect(steps.some(step => step.uses?.startsWith('actions/setup-node@'))).toBe(true);
  expect(workflow.jobs.check.steps.find(step => step.name === 'Generated check summary')).toMatchObject({ if: "always() && needs.entry.outputs.shortpass != 'true'", run: 'make ci-check PHASE=summary' });
  expect(workflow.jobs.conformance.steps.find(step => step.run === 'make ci-check PHASE=conformance')).toMatchObject({ run: 'make ci-check PHASE=conformance' });
  expect(workflow.jobs.conformance.if).toContain("needs.entry.outputs.conformance == 'true'");
  const health = steps.find(step => step.name === 'Report source health and complexity')!;
  expect(health.run).toBe('make ci-check PHASE=health-summary');
  expect(health.if).toContain("steps.install.outcome == 'success'");
  expect(steps.filter(step => step.name?.startsWith('Retain')).map(step => step.name)).toEqual(['Retain sanitized HOL evidence', 'Retain entry evidence']);
});


it('bounds the shared runner job and network setup, identity verification and artifact upload steps', () => {
  const job = workflow.jobs.entry;
  expect(job['timeout-minutes']).toBe(20);
  for (const step of job.steps.filter(step => ['actions/checkout', 'actions/setup-node', 'actions/cache/restore', 'actions/cache/save', 'actions/upload-artifact'].includes(String(step.uses).split('@', 1)[0]) || ['Install locked dependencies', 'Verify candidate identity'].includes(String(step.name)))) {
    expect(step['timeout-minutes']).toBe(5);
  }
  const pinnedReference = /^[^@]+@[a-f0-9]{40}$/;
  const release = releaseSchema.parse(parse(readFileSync('.github/workflows/release.yml', 'utf8')));
  for (const job of [...Object.values(workflow.jobs), ...Object.values(release.jobs)]) {
    for (const reference of job.steps.flatMap(step => step.uses ?? [])) expect(reference).toMatch(pinnedReference);
    for (const step of job.steps.filter(step => step.uses?.startsWith('actions/setup-node@'))) {
      expect(step.with).toEqual({ 'node-version': '22', 'package-manager-cache': false });
    }
  }
  expect('actions/checkout@v4').not.toMatch(pinnedReference);
});

it('limits coverage publication and its write permission to main pushes outside the required check', () => {
  expect(workflow.permissions.contents).toBe('read');
  expect(workflow.jobs.check.permissions).toBeUndefined();
  expect(workflow.jobs.check.outputs['coverage-source']).toBe('${{ needs.entry.outputs.coverage-source }}');
  expect(workflow.jobs['coverage-report']).toMatchObject({
    needs: 'check',
    if: "${{ !cancelled() && github.event_name == 'push' && github.ref == 'refs/heads/main' }}",
    'runs-on': 'ubuntu-latest',
    'timeout-minutes': 5,
    'continue-on-error': true,
    permissions: { actions: 'read', contents: 'write' },
  });
  const job = workflow.jobs['code-coverage'];
  expect(job).toMatchObject({
    if: "${{ !cancelled() && github.event_name == 'push' && github.ref == format('refs/heads/{0}', github.event.repository.default_branch) }}",
    needs: ['entry', 'check'],
    'continue-on-error': true,
    permissions: { actions: 'read', contents: 'read', 'code-quality': 'write' },
  });
  const actionlintConfig: unknown = parse(readFileSync('.github/actionlint.yaml', 'utf8'));
  expectCoveragePermissionBoundary(rawWorkflow, actionlintConfig);
  for (const value of ['read', 'none']) {
    const jobs = { ...workflow.jobs, 'code-coverage': { permissions: { [coverageScope]: value } } };
    expect(() => expectCoveragePermissionBoundary({ ...workflow, jobs }, actionlintConfig)).toThrow();
  }
  const duplicateGrant: unknown = parse(workflowText.replace(/^permissions:\n/m, 'permissions:\n  code-quality: write\n'));
  // The authorized job stays intact when the extra grant appears at workflow level.
  expect(() => expectCoveragePermissionBoundary(duplicateGrant, actionlintConfig)).toThrow();
  const candidateGrant = { ...workflow, jobs: { ...workflow.jobs, tests: { permissions: { [coverageScope]: 'write' } } } };
  expect(() => expectCoveragePermissionBoundary(candidateGrant, actionlintConfig)).toThrow();
  const broadMessage = { paths: { [workflowPath]: { ignore: ['unknown permission scope'] } } };
  const broadPath = { paths: { '**': { ignore: [coverageException] } } };
  for (const invalid of [broadMessage, broadPath]) {
    expect(() => expectCoveragePermissionBoundary(rawWorkflow, invalid)).toThrow();
  }
  expect(job.steps.find(step => step.name === 'Check out trusted default-branch source')?.with).toEqual({
    ref: '${{ github.sha }}',
    'persist-credentials': false,
  });
  expect(job.steps.find(step => step.id === 'upload')).toMatchObject({
    if: "steps.verify.outputs.verified == 'true'",
    'continue-on-error': true,
    with: { label: 'code-coverage/i247', language: 'TypeScript' },
  });
  expect(workflow.jobs.check.steps.find(step => step.name === 'Summarize dispatch coverage eligibility')?.if)
    .toBe("github.event_name == 'workflow_dispatch'");
  expect(workflow.jobs.tests.steps.filter(step => step.run?.includes('make ci-check PHASE=tests'))).toHaveLength(1);
  expect(workflow.jobs.tests.steps.find(step => step.name === 'Retain Cobertura evidence')?.with?.name)
    .toBe('ci-cobertura-${{ github.run_id }}-${{ github.run_attempt }}');
});

it('retains the tuple title and selects the exact merge artifact before identity and installation', () => {
  expect(workflow['run-name']).toContain("inputs.expected_merge && format('PR #{0} · merge {1} · head {2} · base {3} · Checks'");
  const steps = workflow.jobs.entry.steps;
  const exact = steps.find(step => step.name === 'Fetch exact merge result')!;
  expect(exact).toMatchObject({ if: "inputs.expected_merge != ''", 'timeout-minutes': 5 });
  expect(exact.run).toContain('[[ "$EXPECTED_MERGE" =~ ^[a-f0-9]{40}$ ]]');
  expect(exact.run).toContain('git fetch --no-tags --no-write-fetch-head origin "$EXPECTED_MERGE"');
  expect(exact.run).toContain('git checkout --detach "$EXPECTED_MERGE"');
  expect(steps.indexOf(exact)).toBeGreaterThan(0);
  expect(steps.indexOf(exact)).toBeLessThan(steps.findIndex(step => step.name?.includes('Verify candidate identity')));
});


it('names a batch candidate run and identity step with every member PR', () => {
  expect(workflow.on.workflow_dispatch.inputs.candidate_batch).toMatchObject({ type: 'string', required: false });
  expect(workflow.env.CANDIDATE_BATCH).toBe('${{ inputs.candidate_batch }}');
  const format = (template: string, ...args: string[]) => template.replace(/\{(\d+)\}/g, (_, index: string) => args[Number(index)]);
  const replace = (value: string, search: string, replacement: string) => value.split(search).join(replacement);
  const expression = workflow['run-name'].slice(3, -2);
  const title = workflowExpression(expression, 'inputs', 'github', 'format', 'replace');
  const inputs = { candidate_batch: '#682 #678 #684', candidate_short_sha: 'abcdef1', base_short_sha: 'deadbee', runner_lane: 'candidate' };
  expect(title(inputs, { ref_name: 'main' }, format, replace)).toBe('Batch PR #682 #678 #684 · merge abcdef1 · base deadbee · Checks · delivery');
  const step = workflow.jobs.entry.steps.find(item => item.run === 'make ci-check PHASE=identity')!;
  const name = workflowExpression(step.name!.slice(3, -2), 'inputs', 'format', 'replace');
  expect(name({ candidate_batch: '#682 #678 #684' }, format, replace)).toBe('Verify candidate identity · Batch PR #682 #678 #684');
});

it('keeps the short title and full input identity separate', async () => {
  const { mergeResultTitle } = await import('../../src/ci/merge-result.js');
  const inputs = { candidate_pr: '17', expected_merge: 'c'.repeat(40), expected_sha: 'a'.repeat(40), expected_base: 'b'.repeat(40),
    merge_short_sha: 'ccccccc', candidate_short_sha: 'aaaaaaa', base_short_sha: 'bbbbbbb' };
  const format = /inputs\.expected_merge && format\('(PR #[^']+)', ([^)]+)\)/.exec(workflow['run-name'])!;
  const args = format[2].split(', ').map((key: string) => inputs[key.replace('inputs.', '') as keyof typeof inputs]);
  expect(format[1].replace(/\{(\d+)\}/g, (_: string, index: string) => args[Number(index)]))
    .toBe(mergeResultTitle('17', inputs.expected_merge, inputs.expected_sha, inputs.expected_base));
  const step = workflow.jobs.entry.steps.find(item => item.run === 'make ci-check PHASE=identity')!;
  expect(step.name).toContain('inputs.expected_merge, inputs.expected_sha, inputs.expected_base');
  expect(step['timeout-minutes']).toBe(5);
  // GitHub numbers Setup Job as step 1; readiness queries identity at number 5.
  expect(workflow.jobs.entry.steps.indexOf(step) + 2).toBe(5);
});


it('selects disjoint configured runner pools for delivery and ordinary dispatches and main pushes', () => {
  expect(workflow.on.workflow_dispatch.inputs.runner_lane).toMatchObject({ type: 'choice', options: ['ordinary', 'candidate'], default: 'ordinary' });
  expect(workflow.env.RUNNER_LANE).toBe('${{ inputs.runner_lane }}');
  const expression = workflow.jobs.check['runs-on'].slice(3, -2).replace('fromJSON', 'JSON.parse');
  const selectRunner = workflowExpression(expression, 'inputs', 'vars', 'github');
  const select = (inputs: object, vars: object, isPrivate = true) =>
    selectRunner(inputs, vars, { event: { repository: { private: isPrivate } } });
  const vars = { CI_RUNS_ON: '["self-hosted","ordinary"]', CI_CANDIDATE_RUNS_ON: '["self-hosted","candidate"]' };
  expect(select({ runner_lane: 'candidate' }, vars)).toEqual(['self-hosted', 'candidate']);
  expect(select({ runner_lane: 'ordinary' }, vars)).toEqual(['self-hosted', 'ordinary']);
  expect(select({}, vars)).toEqual(['self-hosted', 'ordinary']);
  expect(select({ runner_lane: 'candidate' }, { CI_RUNS_ON: vars.CI_RUNS_ON })).toEqual(['self-hosted', 'ordinary']);
  expect(select({}, {})).toEqual(['ubuntu-latest']);
  expect(select({ runner_lane: 'candidate' }, vars, false)).toEqual(['ubuntu-latest']);
  expect(select({}, vars, false)).toEqual(['ubuntu-latest']);
});


it('omits the SHA on main pushes and preserves short head dispatch titles', () => {
  const expression = workflow['run-name'].slice(3, -2);
  const format = (template: string, ...args: string[]) => template.replace(/\{(\d+)\}/g, (_, index: string) => args[Number(index)]);
  const title = workflowExpression(expression, 'inputs', 'github', 'format');
  const github = { ref_name: 'main', sha: 'a'.repeat(40) };
  expect(title({}, github, format)).toBe('main · Checks');
  expect(title({ runner_lane: 'candidate' }, github, format)).toBe('main · Checks · delivery');
  expect(title({ candidate_pr: '17', candidate_short_sha: 'aaaaaaa' }, github, format)).toBe('PR #17 · aaaaaaa · Checks · ordinary');
});

it('cleans the retained launcher install after failed jobs and reports disk without gating', () => {
  const job = workflow.jobs.entry;
  const notice = job.steps.find(step => step.name === 'Free disk before checks')!;
  expect(notice['continue-on-error']).toBe(true);
  const cleanup = job.steps.at(-1)!;
  expect(cleanup.if).toBe('always()');
  const temp = temporaryDirectory('runner-cleanup-');
  try {
    const retained = join(temp.path, 'i247-package-test');
    mkdirSync(join(retained, 'prefix/node_modules'), { recursive: true });
    const env = { ...process.env, HOME: temp.path, CACHE_ROOT: '', RUNNER_TEMP: temp.path, RUNNER_NAME: 'fixture-runner', I247_PACKAGE_TEMP: retained, GITHUB_ENV: join(temp.path, 'github-env') };
    const before = spawnSync('bash', ['-e', '-c', notice.run!], { env, encoding: 'utf8' });
    expect(before.status).toBe(0);
    expect(readFileSync(env.GITHUB_ENV, 'utf8')).toBe(`TMPDIR=${temp.path}\n`);
    expect(before.stdout).toMatch(/::notice::Free disk before checks on fixture-runner = \d+ KiB/);
    const result = spawnSync('bash', ['-e', '-c', cleanup.run!], { env, encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/::notice::Free disk after checks on fixture-runner = \d+ KiB/);
    expect(existsSync(retained)).toBe(false);
    expect(spawnSync('bash', ['-e', '-c', cleanup.run!], { env: { ...env, I247_PACKAGE_TEMP: '' } }).status).toBe(0);
  } finally { temp.remove(); }
});

it('retains only the current ref npm cache and removes legacy entries even after failures', () => {
  const cleanup = workflow.jobs.entry.steps.at(-1)!;
  expect(cleanup.env?.CACHE_ROOT).toBe('${{ steps.local.outputs.root }}');
  const temp = temporaryDirectory('runner-cache-cleanup-');
  try {
    const current = join(temp.path, '.cache/i247/npm-content-v1/current');
    const obsolete = join(temp.path, '.cache/i247/npm-content-v1/previous');
    const legacy = join(temp.path, '.cache/project-24-7/npm-content-v1');
    for (const path of [current, obsolete, legacy]) mkdirSync(join(path, '_cacache/content-v2'), { recursive: true });
    const env = { ...process.env, HOME: temp.path, CACHE_ROOT: current, RUNNER_TEMP: temp.path, I247_PACKAGE_TEMP: '' };
    const result = spawnSync('bash', ['-eu', '-c', cleanup.run!], { env, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    expect(existsSync(join(current, '_cacache/content-v2'))).toBe(true);
    expect(existsSync(obsolete)).toBe(false);
    expect(existsSync(legacy)).toBe(false);
    expect(spawnSync('bash', ['-eu', '-c', cleanup.run!], { env: { ...env, CACHE_ROOT: '' } }).status).toBe(0);
    expect(existsSync(current)).toBe(false);
  } finally { temp.remove(); }
});


it('coalesces pushes per branch and isolates candidate, ordinary and input-less fallback dispatches', () => {
  const concurrency = workflow.concurrency;
  const format = (template: string, value: string) => template.replace('{0}', value);
  const group = workflowExpression(concurrency.group.slice(3, -2), 'inputs', 'github', 'format');
  const cancel = workflowExpression(concurrency['cancel-in-progress'].slice(3, -2), 'inputs', 'github');
  const push = { event_name: 'push', ref_name: 'main', run_id: '1' };
  for (const ref_name of ['main', 'dev']) {
    const branchPush = { ...push, ref_name };
    expect(group({}, branchPush, format)).toBe(`check-push-${ref_name}`);
    expect(group({}, { ...branchPush, run_id: '2' }, format)).toBe(`check-push-${ref_name}`);
    expect(cancel({}, branchPush)).toBe(false);
  }
  const dispatch = { ...push, event_name: 'workflow_dispatch' };
  for (const candidate_ref of ['feature', 'main', 'refs/heads/main', 'i247/batch/abc', '']) {
    const inputs = { candidate_ref };
    expect(group(inputs, dispatch, format)).toBe(`check-dispatch-${candidate_ref || '1'}`);
    expect(cancel(inputs, dispatch)).toBe(true);
  }
  expect(group({}, { ...dispatch, run_id: '2' }, format)).toBe('check-dispatch-2');
});

it('shows readable phase labels without changing phase commands or step IDs', () => {
  const steps = workflow.jobs.entry.steps;
  expect(steps.every(step => typeof step.name === 'string')).toBe(true);
  expect(steps.filter(step => step.id).map(step => step.id)).toEqual(['delivered', 'hol', 'plan', 'local', 'cloud', 'install']);
  expect(steps.filter(step => /^make ci-check PHASE=/.test(step.run ?? '')).map(step => step.name)).toEqual([
    expect.stringContaining('Verify candidate identity'), 'Plan required checks',
    'Check repository structure', 'Validate architecture decisions', 'Lint and type-check source and tests',
    'Check for duplicate code', 'Check for dead code', 'Enforce code quality limits',
    'Report source health and complexity', 'Collect entry metrics',
  ]);
});

it('requires verified HOL on selective and delivered-tree paths in the aggregate step', () => {
  const entry = workflow.jobs.entry;
  const hol = entry.steps.find(step => step.id === 'hol');
  expect(hol).toMatchObject({ run: 'make hol' });
  expect(hol?.if).toBeUndefined();
  expect(entry.outputs.hol).toBe('${{ steps.hol.outputs.verified }}');
  const aggregate = workflow.jobs.check.steps.find(step => step.name === 'Verify successful required jobs');
  expect(aggregate?.env?.HOL_VERIFIED).toBe('${{ needs.entry.outputs.hol }}');
  const run = aggregate?.run;
  if (!run) throw new Error('Aggregate verification step missing');
  for (const mode of [{ SHORTPASS: 'true' }, { SELECTIVE: 'true' }]) {
    const env = { ENTRY_RESULT: 'success', TESTS_RESULT: 'skipped', CONFORMANCE_RESULT: 'skipped', ...mode };
    expect(spawnSync('bash', ['-ec', run], { env: { ...env, HOL_VERIFIED: 'true' } }).status).toBe(0);
    expect(spawnSync('bash', ['-ec', run], { env }).status).toBe(1);
    const failed = { ...env, ENTRY_RESULT: 'failure' };
    expect(spawnSync('bash', ['-ec', run], { env: failed }).status).toBe(1);
  }
});
