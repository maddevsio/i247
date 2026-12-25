import { z } from 'zod';
import { verdictSchema } from '../../src/cli/command-verdicts.js';
import { expect, it } from 'vitest';
import { commandCatalog } from '../../src/cli/command-catalog.js';
import { requestValues } from '../../src/cli/request.js';
import { commandFields, commandSchema, schemaDocument } from '../../src/cli/command-schema.js';
import { runCli } from '../../src/cli/cli.js';
import { jsonFileFixture } from '../fixtures/input/json-file.js';
import { fixtureConfigFile } from '../fixtures/config-file.js';

const printedSchema = z.object({ input: z.record(z.string(), z.unknown()) });
const emittedImplementationSchema = z.fromJSONSchema(schemaDocument('task-impl').input);

const emittedCommandInputs = new Map<string, z.ZodType>();
for (const { name } of commandCatalog) emittedCommandInputs.set(name, z.fromJSONSchema(schemaDocument(name).input));

const selectorSamples: Record<string, string> = { issues: '12,34', mode: 'head', ade: 'orca', action: 'keep', lane: 'candidate', to: 'owner', operation: 'list', entity: 'finding', status: 'open', classification: 'unknown', 'observed-at': '2026-11-17T17:00:00.000Z', 'min-age-hours': '1', 'stale-hours': '24', 'recent-hours': '24', override: 'interval=30s' };

it.each(commandCatalog)('uses one schema for both request modes of $name', async entry => {
  const fixtureFile = fixtureConfigFile();
  try {
    const input = commandSchema(entry.name);
    const subcommands: Readonly<Record<string, string | undefined>> = {
      state: 'status', schedule: 'run', adr: 'new', handover: 'read',
    };
    const subcommand = subcommands[entry.name] ?? 'show';
    const selectors: Record<string, string | boolean> = entry.name === 'update' ? { ...selectorSamples, check: false } : selectorSamples;
    const sample = Object.fromEntries(Object.entries(commandFields(entry.name)).map(([key, schema]) => {
      let value: boolean | string = selectors[key] ?? 'example';
      if (['rollback', 'draft', 'override-config-ade', 'native'].includes(key)) value = false;
      else if (key === 'command') value = subcommand;
      else if (['id', 'replacement-id'].includes(key)) value = '0007';
      else if (key === 'config') value = fixtureFile.path;
      else if (key === 'verdict' && entry.name === 'decide') value = 'accept';
      else if (['quiet', 'wait', 'dry-run', 'force', 'diagnostics', 'apply', 'retry', 'refresh', 'inventory', 'defaults', 'bindings'].includes(key)) value = true;
      else if (['issue', 'pr', 'row', 'max', 'run', 'tick-seconds'].includes(key)) value = '1';
      else if (key === 'verdict' && entry.name === 'review') value = 'approve';
      else if (key === 'format') value = 'json';
      expect(schema.safeParse(value).success).toBe(true);
      return [key, value];
    }));
    if (entry.name === 'adr') for (const key of ['id', 'replacement-id', 'tag', 'status']) delete sample[key];
    if (entry.name === 'config') for (const key of ['bindings', 'ade', 'native']) delete sample[key];
    const { role, session, ...body } = sample;
    const identity = { ...(role ? { role } : {}), ...(session ? { session } : {}) };
    const request = jsonFileFixture(body);
    try {
      const positionals = [entry.name];
      const flags = requestValues(entry.name, sample, positionals);
      const json = requestValues(entry.name, { input: request.path, ...identity }, [entry.name]);
      expect(json).toEqual(flags);
      let printed = '';
      await runCli([entry.name, '--schema'], text => { printed = text; });
      expect(JSON.parse(printed)).toEqual(schemaDocument(entry.name));
      expect(emittedCommandInputs.get(entry.name)!.safeParse(body).success).toBe(true);
      expect(input.safeParse(sample).success).toBe(true);
    } finally { request.remove(); }
  } finally { fixtureFile.remove(); }
});

it('validates the documented JSON write payload independently of trusted startup identity', () => {
  const payload = { issue: '287', pr: '327', summary: 'Verified result' };
  const input = emittedImplementationSchema;
  expect(input.safeParse(payload).success).toBe(true);
  expect(input.safeParse({ ...payload, role: 'implementer', session: 'forged' }).success).toBe(false);
  const request = jsonFileFixture(payload);
  try {
    expect(requestValues('task-impl', { input: request.path, role: 'implementer', session: 'trusted' }, ['task-impl'])).toEqual({ ...payload, role: 'implementer', session: 'trusted' });
  } finally { request.remove(); }
});


it('emits and enforces configured verdict enums using trusted startup context', async () => {
  const { configuration } = await import('../fixtures/configuration.js');
  const factory = configuration();
  factory.githubReadiness!.decisions = { review: { roles: ['reviewer'], criterion: 'TASK-REVIEW', marker: 'Review', verdicts: { positive: 'ship', negative: 'block' }, required: 'all', kind: 'agent', guidance: 'code-review', humanHandoff: false } };
  const configFile = jsonFileFixture(factory);
  try {
    const config = configFile.path;
    for (const command of ['review', 'decide']) {
      const selectors = { config, role: 'reviewer', session: 'trusted' };
      let printed = ''; await runCli([command, '--schema', '--config', config, '--role', 'reviewer'], text => { printed = text; });
      // oxlint-disable-next-line zod/no-function-scoped-schema -- Validate the actual schema emitted for the temporary configuration.
      const schema = z.fromJSONSchema(printedSchema.parse(JSON.parse(printed)).input);
      const request = jsonFileFixture({ issue: '287', pr: '327', text: 'Evidence', verdict: 'ship' });
      try { expect(requestValues(command, { input: request.path, role: 'reviewer', session: 'trusted' }, [command], config).verdict).toBe('ship'); }
      finally { request.remove(); }
      for (const verdict of ['ship', 'block', 'approve', 'unexpected']) {
        const payload = { issue: '287', pr: '327', text: 'Evidence', verdict };
        const valid = ['ship', 'block'].includes(verdict);
        expect(schema.safeParse(payload).success).toBe(valid);
        expect(commandSchema(command, selectors).safeParse({ ...payload, ...selectors }).success).toBe(valid);
      }
    }
    expect(schemaDocument('decide', { project: 'missing' }, factory).input).toBeDefined();
    expect(schemaDocument('review', { role: 'missing' }, factory).input).toBeDefined();
    expect(schemaDocument('decide', {}, factory).input).toBeDefined();
    delete factory.githubReadiness;
    const unconfigured = verdictSchema('review', {}, factory)!;
    expect(unconfigured.safeParse('approve').success).toBe(true);
    expect(unconfigured.safeParse('ship').success).toBe(false);
  } finally { configFile.remove(); }
});

it('rejects invalid issue identifiers and unknown command names', () => {
  for (const value of ['0', '-1', '2.2', '9007199254740992']) expect(commandSchema('task-status').safeParse({ issue: value }).success).toBe(false);
  for (const command of ['missing', 'constructor', '__proto__']) expect(() => commandSchema(command)).toThrow('Unknown command');
});
