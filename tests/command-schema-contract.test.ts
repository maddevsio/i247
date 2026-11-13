import { z } from 'zod';
import { expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as schemas from '../src/command-schema.js';
import { requestValues } from '../src/cli-request.js';
import { runCli } from '../src/cli.js';
import { configuration } from './fixture.js';
import { temporaryDirectory } from './temp-directory.js';

it('validates the documented JSON write payload independently of trusted startup identity', () => {
  const payload = { project: 'i247', issue: '287', pr: '327', summary: 'Verified result' };
  const input = z.fromJSONSchema(schemas.schemaDocument('task-result').input);
  expect(input.safeParse(payload).success).toBe(true);
  expect(input.safeParse({ ...payload, role: 'implementer', session: 'forged' }).success).toBe(false);
  const temp = temporaryDirectory('payload-identity-');
  try {
    const file = join(temp.path, 'payload.json'); writeFileSync(file, JSON.stringify(payload));
    expect(requestValues('task-result', { input: file, role: 'implementer', session: 'trusted' }, ['task-result'])).toEqual({ ...payload, role: 'implementer', session: 'trusted' });
  } finally { temp.remove(); }
});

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
    expect(runtime.safeParse({ ...payload, ...content, role: 'implementer', session: 'trusted' }).success).toBe(valid);
  }
  if (command === 'task-edit') for (const content of [{ state: 'auto' }, { priority: 'medium' }]) expect(schema.safeParse({ ...payload, ...content }).success).toBe(true);
});

it('emits and enforces configured verdict enums using trusted startup context', () => {
  const factory = configuration();
  factory.projects.example.githubReadiness!.decisions = { review: { roles: ['reviewer'], criterion: 'TASK-REVIEW', marker: 'Review', verdicts: { positive: 'ship', negative: 'block' }, required: 'all', kind: 'agent', guidance: 'code-review', humanHandoff: false } };
  const temp = temporaryDirectory('configured-schema-');
  try {
    const config = join(temp.path, 'config.json'); writeFileSync(config, JSON.stringify(factory));
    for (const command of ['review', 'decide']) {
      const selectors = { config, project: 'example', role: 'reviewer', session: 'trusted' };
      let printed = ''; runCli([command, '--schema', '--config', config, '--project', 'example', '--role', 'reviewer'], text => { printed = text; });
      const schema = z.fromJSONSchema(JSON.parse(printed).input);
      for (const verdict of ['ship', 'block', 'approve', 'unexpected']) {
        const payload = { project: 'example', issue: '287', pr: '327', text: 'Evidence', verdict };
        const valid = ['ship', 'block'].includes(verdict);
        expect(schema.safeParse(payload).success).toBe(valid);
        expect(schemas.commandSchema(command, selectors).safeParse({ ...payload, ...selectors }).success).toBe(valid);
      }
    }
    expect(schemas.schemaDocument('decide', { project: 'missing' }, factory).input).toBeDefined();
    expect(schemas.schemaDocument('review', { project: 'example', role: 'missing' }, factory).input).toBeDefined();
    expect(schemas.schemaDocument('decide', { project: 'example' }, factory).input).toBeDefined();
  } finally { temp.remove(); }
});

it('refuses extra command-help positionals rather than discarding them', () => {
  expect(() => runCli(['command-help', 'board', 'ignored-extra', '--project', 'i247'], () => {})).toThrow('no extra arguments');
});
