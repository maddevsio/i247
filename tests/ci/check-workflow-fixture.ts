import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';

const checkWorkflow = z.object({
  jobs: z.object({
    check: z.object({
      steps: z.array(z.looseObject({ id: z.string().optional(), name: z.string().optional(), run: z.string().optional() })),
    }),
  }),
});

export function readCheckWorkflowSteps() {
  return checkWorkflow.parse(parse(readFileSync('.github/workflows/check.yml', 'utf8'))).jobs.check.steps;
}
