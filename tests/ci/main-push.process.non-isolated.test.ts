import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { readCheckWorkflowSteps } from './check-workflow-fixture.js';

it('runs the workflow short-pass command before install/build and exposes process failures', () => {
  const directory = mkdtempSync(join(tmpdir(), 'main-push-source-'));
  try {
    cpSync('src', join(directory, 'src'), { recursive: true });
    writeFileSync(join(directory, 'package.json'), '{"type":"module"}');
    const step = readCheckWorkflowSteps().find(item => item.id === 'delivered');
    if (!step?.run) throw new Error('Missing delivery short-pass command');
    expect(step['continue-on-error']).toBeUndefined();
    const sha = 'a'.repeat(40), tree = 'b'.repeat(40), head = 'c'.repeat(40), base = 'd'.repeat(40);
    const output = join(directory, 'output'), summary = join(directory, 'summary');
    const env = { PATH: `${directory}:${dirname(process.execPath)}`, GITHUB_EVENT_NAME: 'push', GITHUB_REF_NAME: 'main',
      GITHUB_SHA: sha, GITHUB_REPOSITORY: 'owner/repo', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary };
    const claim = `Verify candidate identity · PR #10 · merge ${sha} · head ${head} · base ${base} · Checks`;
    const evidenceUrl = 'https://github.com/owner/repo/actions/runs/123/attempts/1';
    for (const testedTree of [tree, base, null]) {
      const responses = {
        'repos/owner/repo/actions/workflows/check.yml/runs?event=workflow_dispatch&status=success&per_page=10&page=1':
          { workflow_runs: [{ id: 123, run_attempt: 1, display_title: 'PR #10 · merge aaaaaaa', conclusion: 'success' }] },
        'repos/owner/repo/actions/runs/123/attempts/1/jobs':
          { jobs: [{ name: 'check', conclusion: 'success', steps: [{ name: claim, conclusion: 'success' }, { name: 'Run conformance matrix', conclusion: 'success' }] }] },
        [`repos/owner/repo/commits/${sha}`]: { sha, commit: { tree: { sha: testedTree } } },
        [`repos/owner/repo/commits/${sha}/pulls`]: [],
      };
      writeFileSync(join(directory, 'git'), `#!${process.execPath}\nconsole.log('${tree}');\n`, { mode: 0o755 });
      writeFileSync(join(directory, 'gh'), `#!${process.execPath}\nconsole.log(JSON.stringify(${JSON.stringify(responses)}[process.argv[3]]));\n`, { mode: 0o755 });
      writeFileSync(output, ''); writeFileSync(summary, '');
      const result = spawnSync('/bin/bash', ['-e', '-c', step.run], { cwd: directory, env, encoding: 'utf8', timeout: 10000 });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr).not.toContain('ERR_MODULE_NOT_FOUND');
      const reused = testedTree === tree;
      expect(readFileSync(output, 'utf8')).toBe(`shortpass=${reused}\ncoverage_source=${reused ? evidenceUrl : ''}\n`);
      if (reused) {
        expect(result.stdout).toContain(`Delivered tree verified: short-pass using ${evidenceUrl}`);
        expect(readFileSync(summary, 'utf8')).toContain('[merge-result run]');
      } else expect(readFileSync(summary, 'utf8')).toBe('');
    }
    const failed = spawnSync('/bin/bash', ['-e', '-c', step.run], { cwd: directory, env: { ...env, GITHUB_OUTPUT: directory }, encoding: 'utf8', timeout: 10000 });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('EISDIR');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('keeps identity position and allows HOL to verify a short pass', () => {
  const workflow = readFileSync('.github/workflows/check.yml', 'utf8');
  const steps = workflow.split(/^ {2}tests:/m)[0]!.split(/^ {6}- /m).slice(1);
  expect(steps[3]).toContain('Verify candidate identity');
  expect(steps[4]).toContain('name: Validate candidate workflows');
  expect(steps[4]).toContain('"$tool/actionlint" -shellcheck= .github/workflows/*.yml');
  const decision = steps.findIndex(item => item.includes('id: delivered'));
  expect(steps[5]).toContain('name: Free disk before checks');
  expect(decision).toBe(6);
  expect(steps[decision]).not.toContain('continue-on-error:');
  const [python, hol, evidence, ...remaining] = steps.slice(decision + 1, -1);
  expect(python).toContain('name: Set up Python for HOL');
  expect(hol).toContain('run: make hol');
  expect(hol).not.toContain('if:');
  expect(evidence).toContain("if: steps.hol.outputs.evidence != ''");
  for (const item of remaining) expect(item).toContain("if: steps.delivered.outputs.shortpass != 'true'");
});
