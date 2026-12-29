import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { workflowExpression } from './workflow-expression.js';

const step = z.object({ id: z.string().optional(), name: z.string(), run: z.string().optional(),
  if: z.string().optional(), env: z.record(z.string(), z.string()).optional() });
const job = z.object({ steps: z.array(step), outputs: z.record(z.string(), z.string()) });
const workflow = z.object({ jobs: z.object({ entry: job, check: job }) })
  .parse(parse(readFileSync('.github/workflows/check.yml', 'utf8')));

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

it.each([
  "inputs['candidate_ref']", 'inputs.unknown', 'true || unexpected()',
  'false && inputs.candidate_ref.toString()', 'true; false', 'true, false',
  'format(...inputs.candidate_ref)', "JSON.parse('[]')", 'true ? true : false',
])('refuses unsupported workflow syntax %s during validation', expression => {
  expect(() => workflowExpression(expression)).toThrow('Unsupported Check workflow expression');
});
