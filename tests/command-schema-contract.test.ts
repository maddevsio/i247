import { z } from 'zod';
import { expect, it } from 'vitest';
import * as schemas from '../src/command-schema.js';

it('preserves the safe-integer boundary in emitted JSON Schema and runtime validation', () => {
  const emitted = z.fromJSONSchema(schemas.schemaDocument('task-status').input);
  const runtime = schemas.commandSchema('task-status');
  for (const issue of ['1', '9', '10', '999999999999999', '8999999999999999', '9000000000000000', '9007199254740990', '9007199254740991', '9007199254740992', '9999999999999999', '10000000000000000', '0', '-1', '01', '1.5', 'word']) {
    const payload = { project: 'i247', issue };
    const valid = /^[1-9][0-9]*$/.test(issue) && BigInt(issue) <= BigInt(Number.MAX_SAFE_INTEGER);
    expect(emitted.safeParse(payload).success, issue).toBe(valid);
    expect(runtime.safeParse(payload).success, issue).toBe(valid);
  }
});

const proseCases = [
  ['task-new', { project: 'i247', title: 'Task' }, 'input-file'],
  ['task-edit', { project: 'i247', issue: '287' }, 'input-file'],
  ['finding', { project: 'i247', class: 'race', title: 'Finding' }, 'input-file'],
  ['review', { project: 'i247', issue: '287', pr: '327', verdict: 'approve' }, 'notes'],
  ['decide', { project: 'i247', issue: '287', pr: '327', verdict: 'accept' }, 'notes'],
  ['task-update', { project: 'i247' }, 'input-file'],
  ['task-decision', { project: 'i247' }, 'input-file'],
] as const;
it.each(proseCases)('requires text or file content for %s in both contracts', (command, payload, file) => {
  const schema = z.fromJSONSchema(schemas.schemaDocument(command).input);
  const runtime = schemas.commandSchema(command);
  for (const content of [{}, { [file]: 'notes.md' }, { text: 'Evidence' }, { [file]: 'notes.md', text: 'Evidence' }]) {
    const valid = Object.keys(content).length > 0;
    expect(schema.safeParse({ ...payload, ...content }).success).toBe(valid);
    const request = { ...payload, ...content, role: 'implementer', session: 'trusted' };
    expect(runtime.safeParse(request).success).toBe(valid);
    expect(schema.safeParse({ ...payload, ...content, unexpected: 'flag' }).success).toBe(false);
    expect(runtime.safeParse({ ...request, unexpected: 'flag' }).success).toBe(false);
  }
  if (command === 'task-edit') for (const content of [{ state: 'auto' }, { priority: 'medium' }]) expect(schema.safeParse({ ...payload, ...content }).success).toBe(true);
});


it('preserves metadata-only edit requests and migration approval modes in both schemas', () => {
  const edit = z.fromJSONSchema(schemas.schemaDocument('task-edit').input);
  for (const change of [{ type: 'Task' }, { parent: '—' }, { depends: '#1' }, { blocks: '—' }]) {
    const payload = { project: 'i247', issue: '287', ...change };
    expect(edit.safeParse(payload).success).toBe(true);
    expect(schemas.commandSchema('task-edit').safeParse({ ...payload, role: 'coordinator', session: 'trusted' }).success).toBe(true);
  }
  const migration = z.fromJSONSchema(schemas.schemaDocument('metadata-migrate').input);
  for (const [mode, valid] of [[{}, true], [{ apply: true }, false], [{ rollback: true }, false], [{ apply: true, digest: 'approved' }, true], [{ rollback: true, digest: 'approved' }, true], [{ apply: true, rollback: true, digest: 'approved' }, false], [{ apply: false, rollback: false }, true], [{ apply: 'yes' }, false]] as const) {
    const payload = { project: 'i247', plan: 'plan.json', ...mode };
    expect(migration.safeParse(payload).success).toBe(valid);
    expect(schemas.commandSchema('metadata-migrate').safeParse({ ...payload, role: 'coordinator', session: 'trusted' }).success).toBe(valid);
  }
});
