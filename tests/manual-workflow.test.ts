import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';
import { expect, it } from 'vitest';

it('protects integrated main and requires an explicit SHA-bound feature dispatch before executing the unchanged gate', () => {
  const workflow = parse(readFileSync('.github/workflows/check.yml', 'utf8'));
  expect(Object.keys(workflow.on)).toEqual(['push', 'workflow_dispatch']);
  expect(workflow.on.push).toEqual({ branches: ['main'] });
  expect(workflow.on.workflow_dispatch.inputs.expected_sha).toMatchObject({ required: true, type: 'string' });
  const steps = workflow.jobs.check.steps as { id?: string; name?: string; uses?: string; with?: Record<string, string>; run?: string; if?: string; env?: Record<string, string> }[];
  expect(workflow.jobs.check['runs-on']).toEqual(['linux', 'fleet-ci']);
  expect(steps[0].with?.ref).toBe('${{ github.sha }}');
  const guard = steps.find(step => step.name === 'Verify candidate identity')!.run!;
  const sha = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const attempt = (run: string, expected: string, event = 'workflow_dispatch') => spawnSync('bash', ['-c', guard], {
    env: { ...process.env, RUN_SHA: run, EXPECTED_SHA: expected, RUN_EVENT: event }, encoding: 'utf8',
  });
  expect(attempt(sha, sha).status).toBe(0);
  expect(attempt(sha, '', 'push').status).toBe(0);
  expect(attempt('f'.repeat(40), sha).status).not.toBe(0);
  expect(attempt(sha, 'f'.repeat(40)).status).not.toBe(0);
  expect(attempt(sha, 'not-a-sha').status).not.toBe(0);
  const install = steps.find(step => step.name === 'Install locked dependencies')!;
  const gate = steps.find(step => step.name === 'Required gate')!;
  expect(install.if).toBeUndefined();
  expect(gate.if).toBeUndefined();
  expect(install.run).toContain('npm ci --cache "$CACHE_ROOT" --prefer-offline');
  expect(gate.run).toContain('make check 2>&1 | tee');
  for (const step of [install, gate]) {
    expect(step.env?.NAPI_RS_FORCE_WASI).toBe('error');
    expect(step.run).toContain('set -euo pipefail');
  }
  expect(steps.findIndex(step => step.name === 'Verify candidate identity')).toBeLessThan(steps.findIndex(step => step.id === 'local'));
  expect(steps.indexOf(install)).toBeLessThan(steps.indexOf(gate));
  expect(steps.find(step => step.uses === 'actions/setup-node@v4')?.with).toEqual({ 'node-version': '22' });
});
