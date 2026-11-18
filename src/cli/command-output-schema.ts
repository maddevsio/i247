import { z } from 'zod';
import { localFindingOutputSchema } from '../findings/local-output.js';

const fields: Record<string, z.ZodType> = {
  command: z.string(), alias: z.string(), next: z.string(), issue: z.number(),
  url: z.string(), label: z.string(), repository: z.string(), number: z.number(), html_url: z.string(),
  role: z.string(), schema: z.json(), flags: z.string(), dryRun: z.boolean(),
  runtime: z.string(), status: z.literal('verified'),
  restartRequired: z.boolean(),
  body: z.string(), labels: z.array(z.string()), passed: z.boolean(),
};
const runtimeFields = ['command', 'runtime', 'status'];
const packageRuntimeFields = [...runtimeFields, 'restartRequired'];
const required: Record<string, string[]> = {
  briefing: ['role'], 'command-help': ['command', 'schema', 'next'],
  'task-new': ['repository', 'label', 'next'], 'task-edit': ['issue', 'body', 'labels', 'next', 'dryRun'],
  verify: ['passed'],
  'task-assign': ['command', 'alias', 'next'], 'task-reconcile': ['command', 'alias', 'next'],
  'task-triage': ['command', 'alias', 'next'],
  'task-start': ['command', 'alias', 'next'], 'task-impl': ['command', 'alias', 'next'],
  review: ['command', 'alias', 'next'], decide: ['command', 'alias', 'next'],
  'task-release': ['command', 'alias', 'next'], 'task-ready': ['command', 'alias', 'next'],
  'task-cleanup': ['command', 'alias', 'next'],
  'harness-install': runtimeFields,
  'harness-update': runtimeFields,
  'harness-rollback': runtimeFields,
  update: packageRuntimeFields, rollback: packageRuntimeFields,
};

/** Facts may gain fields as the domain evolves; arbitrary JSON is never executable input. */
export function commandOutputSchema(command: string) {
  if (command === 'finding') return localFindingOutputSchema;
  if (command === 'adr') return z.union([z.string(), z.array(z.record(z.string(), z.json())), z.record(z.string(), z.json())]);
  if (command === 'github-inventory') return z.array(z.record(z.string(), z.json()));
  const shape = Object.fromEntries((required[command] ?? []).map(key => [key, fields[key]]));
  return z.object(shape).catchall(z.json());
}
