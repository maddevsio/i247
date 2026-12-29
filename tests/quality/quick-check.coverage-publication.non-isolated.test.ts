import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { workflowExpression } from './workflow-expression.js';

type Job = { if: string; steps: { name: string; run?: string }[] };
const workflow = parse(readFileSync('.github/workflows/check.yml', 'utf8')) as { jobs: Record<string, Job> };

function publicationFixture(onCleanup: (callback: () => void) => void) {
  const { path, remove } = temporaryDirectory('i247-coverage-');
  onCleanup(remove);
  const bin = join(path, 'bin');
  const output = join(path, 'output');
  const summary = join(path, 'summary');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/bash
set -eu
case "$*" in
  "auth setup-git") ;;
  'run download 51 --repo maddevsio/i247 --name ci-result-51-4 --dir '*)
    mkdir -p "\${!#}"
    printf '%s' "$MOCK_ARTIFACT" > "\${!#}/ci-result.json"
    ;;
  'api --paginate repos/maddevsio/i247/actions/runs/90/attempts/2/jobs --jq '*)
    [[ "$*" == *'.name == "coverage"'* ]]
    echo 27
    ;;
  'api --paginate repos/maddevsio/i247/check-runs/27/annotations --jq @json')
    [[ "$MOCK_ANNOTATIONS" != error ]]
    printf '%s' "$MOCK_ANNOTATIONS"
    ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  writeFileSync(join(bin, 'timeout'), `#!/bin/bash
if [[ "\${MOCK_LOOKUP_TIMEOUT:-}" == true && "$*" == '35s gh api --paginate '*'/annotations --jq @json' ]]; then
  exit 124
fi
shift
exec "$@"
`, { mode: 0o755 });
  const env = {
    ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: 'maddevsio/i247',
    GITHUB_SERVER_URL: 'https://github.com', GITHUB_SHA: 'a'.repeat(40), RUNNER_TEMP: path,
    GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, GITHUB_RUN_ID: '90', GITHUB_RUN_ATTEMPT: '2',
    SOURCE_RUN: '51', SOURCE_ATTEMPT: '4',
  };
  const run = (name: string, overrides: Record<string, string> = {}) => {
    const script = Object.values(workflow.jobs).flatMap(job => job.steps).find(step => step.name === name)?.run;
    expect(script).toBeTruthy();
    writeFileSync(output, '');
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', script!], {
      env: { ...env, ...overrides }, encoding: 'utf8',
    });
    return { actual: readFileSync(output, 'utf8'), status: result.status, stderr: result.stderr };
  };
  return { path, run, summary };
}

it('admits only non-cancelled main pushes in the owning repository for both jobs', () => {
  for (const name of ['coverage', 'coverage-report']) {
    const condition = workflowExpression(workflow.jobs[name].if.slice(3, -2));
    const main = { repository: 'maddevsio/i247', event_name: 'push', ref: 'refs/heads/main' };
    expect(condition({ github: main, cancelled: false })).toBe(true);
    expect(condition({ github: main, cancelled: true })).toBe(false);
    for (const change of [{ repository: 'fork/i247' }, { event_name: 'workflow_dispatch' },
      { event_name: 'pull_request' }, { ref: 'refs/heads/dev' }]) {
      expect(condition({ github: { ...main, ...change }, cancelled: false })).toBe(false);
    }
  }
  const steps = workflow.jobs['coverage-report'].steps;
  expect(steps.find(step => step.name === 'Verify GitHub processing'))
    .toMatchObject({ if: '${{ !cancelled() }}', 'continue-on-error': true });
  expect(steps.find(step => step.name === 'Publish badge and report'))
    .toMatchObject({ if: "${{ success() && github.ref == 'refs/heads/main' }}" });
});

it('resolves exact full and reused attempts before upload and forwards failed or selective eligibility', ({ onTestFinished }) => {
  const { run } = publicationFixture(onTestFinished);
  const resolve = (overrides: Record<string, string> = {}) => run('Resolve coverage source', {
    SHORTPASS: 'false', SELECTIVE: 'false', CHECK_RESULT: 'success', ...overrides,
  });
  expect(resolve().actual).toBe('run=90\nattempt=2\neligible=true\n');
  const reused = { SHORTPASS: 'true', COVERAGE_SOURCE: 'https://github.com/maddevsio/i247/actions/runs/51/attempts/4' };
  expect(resolve(reused).actual).toBe('run=51\nattempt=4\neligible=true\n');
  expect(resolve({ ...reused, COVERAGE_SOURCE: reused.COVERAGE_SOURCE.replace('maddevsio', 'fork') }).actual)
    .toBe('eligible=false\nreason=exact source attempt unavailable\n');
  const ineligible: Record<string, string>[] = [{ SELECTIVE: 'true' }, { CHECK_RESULT: 'failure' }];
  for (const override of ineligible) {
    expect(resolve(override).actual).toBe('run=90\nattempt=2\neligible=false\nreason=successful full Check required\n');
  }
});

it('uses the current upload job annotations and distinguishes skip, failure and unconfirmed processing', ({ onTestFinished }) => {
  const { run } = publicationFixture(onTestFinished);
  const verify = (outcome: string, annotations: string, processing = 'success') =>
    run('Verify GitHub processing', {
      UPLOAD_OUTCOME: outcome, MOCK_ANNOTATIONS: annotations, PROCESSING: processing, REASON: 'Cobertura evidence unavailable',
    }).actual;
  expect(verify('success', '[]')).toBe('status=Processed\nreason=\n');
  expect(verify('success', '[]\n[{"message":"Skipped coverage processing: unchanged"}]'))
    .toBe('status=Skipped\nreason=GitHub skipped processing\n');
  expect(verify('success', '[]', '')).toBe('status=Processing unconfirmed\nreason=processing evidence unavailable\n');
  expect(verify('success', '{}')).toBe('status=Processing unconfirmed\nreason=annotations unavailable\n');
  expect(verify('success', 'error')).toBe('status=Processing unconfirmed\nreason=annotations unavailable\n');
  expect(verify('failure', '[]')).toBe('status=Failed\nreason=upload failed\n');
  expect(verify('skipped', '[]')).toBe('status=Skipped\nreason=Cobertura evidence unavailable\n');
});

it('renders independently measured public coverage and summarizes both destination outcomes', ({ onTestFinished }) => {
  const { path, run, summary } = publicationFixture(onTestFinished);
  const stages = [{ name: 'tests', metrics: { statements: 100, branches: 82.5, functions: 95, lines: 99 } }];
  const read = (runId: string, attempt: string) => run('Read coverage metrics', {
    MOCK_ARTIFACT: JSON.stringify({ run: runId, attempt, stages }),
  }).actual.trim().slice('metrics='.length);
  const values = read('51', '4');
  expect(values).toBe('[100,82.5,95,99]');
  expect(run('Generate README badge').status).toBe(0);
  expect(run('Generate Markdown report').status).toBe(0);
  const site = join(path, 'coverage-site');
  expect(readFileSync(join(site, 'coverage.svg'), 'utf8')).toContain('Coverage: 82.5%');
  expect(readFileSync(join(site, 'README.md'), 'utf8')).toContain('/runs/51/attempts/4');
  expect(read('51', '3')).toBe('[null,null,null,null]');
  expect(run('Read coverage metrics', { SOURCE_ATTEMPT: '5' }).actual).toBe('metrics=[null,null,null,null]\n');
  expect(run('Generate README badge').status).toBe(0);
  expect(readFileSync(join(site, 'coverage.svg'), 'utf8')).toContain('fill="#555"');
  const summarize = (github: string, outcome: string, status = '') => run('Write coverage summary', {
    COVERAGE_METRICS: values, GITHUB_COVERAGE_STATUS: github, PUBLIC_OUTCOME: outcome, PUBLIC_REPORT_STATUS: status, PUBLIC_BADGE_STATUS: status,
  });
  expect(summarize('Failed', 'success', 'Updated').status).toBe(0);
  expect(summarize('Processed', 'failure').status).toBe(0);
  expect(summarize('Skipped', 'success', 'Skipped · main advanced').status).toBe(0);
  expect(readFileSync(summary, 'utf8')).toContain('GitHub coverage: Failed\n\nPublic report: Updated');
  const text = readFileSync(summary, 'utf8');
  expect(text).toContain('GitHub coverage: Processed\n\nPublic report: Failed');
  expect(text).toContain('README badge: Skipped · main advanced');
  expect(text).toContain('[Check 51 · attempt 4](https://github.com/maddevsio/i247/actions/runs/51/attempts/4)');
  expect(text).toContain('[Public coverage report](https://github.com/maddevsio/i247/blob/coverage-report/README.md)');
});

it('publishes both files together and skips unchanged or superseded writes', ({ onTestFinished }) => {
  const { path, run, summary } = publicationFixture(onTestFinished);
  const remote = join(path, 'maddevsio', 'i247.git');
  mkdirSync(remote, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: remote, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '--bare', '-q');
  const tree = git('mktree');
  const sha = git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit-tree', tree, '-m', 'main');
  git('update-ref', 'refs/heads/main', sha);
  const processing = run('Verify GitHub processing', {
    UPLOAD_OUTCOME: 'success', PROCESSING: 'success', MOCK_LOOKUP_TIMEOUT: 'true',
  });
  expect(processing).toMatchObject({ status: 0, actual: 'status=Processing unconfirmed\nreason=annotations unavailable\n' });
  const stages = [{ name: 'tests', metrics: { statements: 100, branches: 82.5, functions: 95, lines: 99 } }];
  const read = run('Read coverage metrics', { MOCK_ARTIFACT: JSON.stringify({ run: '51', attempt: '4', stages }) });
  expect(read.status).toBe(0);
  expect(run('Generate README badge').status).toBe(0);
  expect(run('Generate Markdown report').status).toBe(0);
  const publish = (head = sha) => run('Publish badge and report', { GITHUB_SERVER_URL: `file://${path}`, GITHUB_SHA: head });
  expect(publish().actual).toBe('report=Updated\nbadge=Updated\n');
  expect(run('Write coverage summary', {
    COVERAGE_METRICS: read.actual.trim().slice('metrics='.length), GITHUB_COVERAGE_STATUS: 'Processing unconfirmed',
    GITHUB_COVERAGE_REASON: 'annotations unavailable', PUBLIC_REPORT_STATUS: 'Updated', PUBLIC_BADGE_STATUS: 'Updated',
  }).status).toBe(0);
  const text = readFileSync(summary, 'utf8');
  expect(text).toContain('GitHub coverage: Processing unconfirmed · annotations unavailable');
  expect(text).toContain('Public report: Updated\n\nREADME badge: Updated');
  const site = join(path, 'coverage-site');
  const branch = 'refs/heads/coverage-report';
  const first = git('rev-parse', branch);
  expect(git('ls-tree', '--name-only', first)).toBe('README.md\ncoverage.svg');
  expect(publish().actual).toBe('report=Unchanged\nbadge=Unchanged\n');
  writeFileSync(join(site, 'README.md'), 'new report');
  expect(publish().actual).toBe('report=Updated\nbadge=Unchanged\n');
  const latest = git('rev-parse', branch);
  writeFileSync(join(site, 'README.md'), 'superseded report');
  expect(publish('b'.repeat(40)).actual).toBe('report=Skipped · main advanced\nbadge=Skipped · main advanced\n');
  writeFileSync(join(remote, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  expect(publish()).toMatchObject({ status: 1, actual: '' });
  expect(git('rev-parse', branch)).toBe(latest);
});
