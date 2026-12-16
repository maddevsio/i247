import { z } from 'zod';
import { localFindingOutputSchema } from '../findings/local-output.js';

const text = z.string();
const boolean = z.boolean();
const jsonValue = z.json();
const jsonRecord = z.record(text, jsonValue);
const jsonRecords = z.array(jsonRecord);
const genericOutput = z.object({}).catchall(jsonValue);
const handoffOutput = genericOutput.extend({ command: text, alias: text, next: text });
const runtimeOutput = genericOutput.extend({ command: text, runtime: text, status: z.literal('verified') });
const packageRuntimeOutput = runtimeOutput.extend({ restartRequired: boolean });
const updateIdentity = { sha: text.optional(), version: text.optional(), releaseNotes: text.optional() };
const releaseIdentity = z.object({ sha: text, version: text });
const releaseCheck = genericOutput.extend({
  command: text, runtime: text, active: releaseIdentity.nullable(),
  latest: releaseIdentity.extend({ releaseNotes: text }).nullable(),
});
const updateOutput = z.discriminatedUnion('status', [
  packageRuntimeOutput.extend({ ...updateIdentity, sha: text }),
  releaseCheck.extend({ status: z.literal('up-to-date') }),
  releaseCheck.extend({ status: z.literal('update-available') }),
  releaseCheck.extend({ status: z.literal('unknown'), reason: text }),
  genericOutput.extend({ command: text, runtime: text, status: z.literal('refused'), reason: text, ...updateIdentity }),
]);

const outputSchemas = new Map<string, z.ZodType>([
  ['version', releaseIdentity.extend({ origin: z.enum(['release', 'source', 'unknown']) })],
  ['briefing', genericOutput.extend({ role: text })],
  ['command-help', genericOutput.extend({ command: text, schema: z.json(), next: text })],
  ['task-new', genericOutput.extend({ repository: text, label: text, next: text })],
  ['task-edit', genericOutput.extend({ issue: z.number(), body: text, labels: z.array(text), next: text, dryRun: boolean })],
  ['verify', genericOutput.extend({ passed: boolean })],
  ['finding', localFindingOutputSchema],
  ['adr', z.union([text, jsonRecords, z.record(text, z.json())])],
  ['github-inventory', jsonRecords],
  ['update', updateOutput],
  ['rollback', packageRuntimeOutput],
]);
for (const command of ['task-assign', 'task-reconcile', 'task-triage', 'task-start', 'task-impl',
  'review', 'decide', 'task-release', 'task-ready', 'task-cleanup']) outputSchemas.set(command, handoffOutput);
outputSchemas.set('install-from-source', runtimeOutput);

/** Facts may gain fields as the domain evolves; arbitrary JSON is never executable input. */
export function commandOutputSchema(command: string) {
  return outputSchemas.get(command) ?? genericOutput;
}
