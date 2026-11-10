import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { expect, it } from 'vitest';

it('keeps stable required job, explicit title inputs and one always-generated structured summary', () => {
  const workflow = parse(readFileSync('.github/workflows/check.yml', 'utf8'));
  expect(Object.keys(workflow.on)).toEqual(['push', 'workflow_dispatch']);
  expect(workflow.on.push).toEqual({ branches: ['main'] });
  expect(workflow.on.workflow_dispatch.inputs.expected_sha).toMatchObject({ required: true, type: 'string' });
  expect(workflow['run-name']).toContain('inputs.candidate_short_sha || github.sha');
  expect(workflow['run-name']).toContain('PR #{0}');
  const steps = workflow.jobs.check.steps as { name?: string; uses?: string; if?: string; with?: { ref: string }; run?: string }[];
  expect(workflow.jobs.check['runs-on']).toEqual(['linux', 'fleet-ci']);
  expect(steps[0].with?.ref).toBe('${{ github.sha }}');
  expect(steps.find(step => step.name === 'Verify candidate identity')?.run).toBe('make ci-check PHASE=identity');
  expect(steps.find(step => step.name === 'Required gate')?.run).toBe('make ci-check PHASE=gates');
  expect(steps.find(step => step.name === 'Generated check summary')).toMatchObject({ if: 'always()', run: 'make ci-check PHASE=summary' });
  expect(steps.filter(step => step.name?.startsWith('Retain'))).toHaveLength(2);
});
