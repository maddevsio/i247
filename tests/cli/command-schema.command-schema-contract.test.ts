import { z } from 'zod';
import { expect, it } from 'vitest';
import * as schemas from '../../src/cli/command-schema.js';

const emittedFindingSchema = z.fromJSONSchema(schemas.schemaDocument('finding').input);

const emittedEditSchema = z.fromJSONSchema(schemas.schemaDocument('task-edit').input);

const emittedStatusSchema = z.fromJSONSchema(schemas.schemaDocument('task-status').input);

it('preserves the safe-integer boundary in emitted JSON Schema and runtime validation', () => {
  const emitted = emittedStatusSchema;
  const runtime = schemas.commandSchema('task-status');
  for (const issue of ['1', '9', '10', '999999999999999', '8999999999999999', '9000000000000000', '9007199254740990', '9007199254740991', '9007199254740992', '9999999999999999', '10000000000000000', '0', '-1', '01', '1.5', 'word']) {
    const payload = { issue };
    const valid = /^[1-9][0-9]*$/.test(issue) && BigInt(issue) <= BigInt(Number.MAX_SAFE_INTEGER);
    expect(emitted.safeParse(payload).success, issue).toBe(valid);
    expect(runtime.safeParse(payload).success, issue).toBe(valid);
  }
});

const proseCases = [
  ['task-new', { title: 'Task', state: 'auto' }, 'input-file'],
  ['task-edit', { issue: '287', state: 'auto' }, 'input-file'],
  ['review', { issue: '287', pr: '327', verdict: 'approve' }, 'notes'],
  ['decide', { issue: '287', pr: '327', verdict: 'accept' }, 'notes'],
  ['task-update', {}, 'input-file'],
  ['task-decision', {}, 'input-file'],
] as const;
const emittedProseSchemas = new Map<string, z.ZodType>();
for (const [command] of proseCases) emittedProseSchemas.set(command, z.fromJSONSchema(schemas.schemaDocument(command).input));
it.each(proseCases)('requires text or file content for %s in both contracts', (command, payload, file) => {
  const schema = emittedProseSchemas.get(command)!;
  const runtime = schemas.commandSchema(command);
  for (const content of [{}, { [file]: 'notes.md' }, { text: 'Evidence' }, { [file]: 'notes.md', text: 'Evidence' }]) {
    const valid = command === 'task-edit' || Object.keys(content).length > 0;
    expect(schema.safeParse({ ...payload, ...content }).success).toBe(valid);
    const request = { ...payload, ...content, role: 'implementer', session: 'trusted' };
    expect(runtime.safeParse(request).success).toBe(valid);
    expect(schema.safeParse({ ...payload, ...content, unexpected: 'flag' }).success).toBe(false);
    expect(runtime.safeParse({ ...request, unexpected: 'flag' }).success).toBe(false);
  }
  if (command === 'task-edit') for (const content of [{ state: 'auto' }, { priority: 'medium' }]) expect(schema.safeParse({ ...payload, ...content }).success).toBe(true);
});


it('preserves metadata-only edit requests in both schemas', () => {
  const edit = emittedEditSchema;
  for (const change of [{ type: 'Task' }, { parent: '—' }, { depends: '#1' }, { blocks: '—' }]) {
    const payload = { issue: '287', state: 'auto', ...change };
    expect(edit.safeParse(payload).success).toBe(true);
    expect(schemas.commandSchema('task-edit').safeParse({ ...payload, role: 'coordinator', session: 'trusted' }).success).toBe(true);
  }
});

it('defers finding text admission to the owner for status-only updates', () => {
  const payload = { operation: 'status', id: 'finding-748', status: 'fixing' };
  expect(emittedFindingSchema.safeParse(payload).success).toBe(true);
  expect(schemas.commandSchema('finding').safeParse({ ...payload, role: 'coordinator', session: 'trusted' }).success).toBe(true);
});
