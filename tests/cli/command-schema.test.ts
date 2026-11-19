import { z } from 'zod';
import { verdictSchema } from '../../src/cli/command-verdicts.js';
import { expect, it } from 'vitest';
import { commandCatalog } from '../../src/cli/command-catalog.js';
import { requestValues } from '../../src/cli/cli-request.js';
import { commandFields, commandSchema, schemaDocument } from '../../src/cli/command-schema.js';
import { runCli } from '../../src/cli/cli.js';
import { jsonFileFixture } from '../fixtures/input/json-file.js';
import { fixtureConfigFile } from '../fixtures/config-file.js';

const selectorSamples: Record<string, string> = { mode: 'head', action: 'keep', lane: 'candidate', to: 'owner', operation: 'list', entity: 'finding', status: 'open', classification: 'unknown', 'observed-at': '2026-11-17T17:00:00.000Z', 'min-age-hours': '1', 'stale-hours': '24', 'recent-hours': '24' };

it.each(commandCatalog)('uses one schema for both request modes of $name', entry => {
  const fixtureFile = fixtureConfigFile();
  try {
    const input = commandSchema(entry.name);
    const subcommand = entry.name === 'state' ? 'status' : entry.name === 'schedule' ? 'run' : entry.name === 'adr' ? 'new' : entry.name === 'handover' ? 'read' : 'show';
    const sample = Object.fromEntries(Object.entries(commandFields(entry.name)).map(([key, schema]) => {
      const value = key === 'rollback' ? false : key === 'command' ? subcommand : ['id', 'replacement-id'].includes(key) ? '0007' : key === 'config' ? fixtureFile.path : key === 'verdict' && entry.name === 'decide' ? 'accept' : ['quiet', 'wait', 'dry-run', 'send-owner-now', 'apply', 'rollback', 'retry', 'inventory', 'defaults'].includes(key) ? true : ['issue', 'pr', 'row', 'max', 'run', 'tick-seconds'].includes(key) ? '1' : key === 'verdict' && entry.name === 'review' ? 'approve' : key === 'format' ? 'json' : selectorSamples[key] ?? 'example';
      expect(schema.safeParse(value).success).toBe(true);
      return [key, value];
    }));
    if (entry.name === 'adr') for (const key of ['id', 'replacement-id', 'tag', 'status']) delete sample[key];
    const { role, session, ...body } = sample;
    const identity = { ...(role ? { role } : {}), ...(session ? { session } : {}) };
    const request = jsonFileFixture(body);
    try {
      const positionals = [entry.name];
      const flags = requestValues(entry.name, sample, positionals);
      const json = requestValues(entry.name, { input: request.path, ...identity }, [entry.name]);
      expect(json).toEqual(flags);
      let printed = '';
      runCli([entry.name, '--schema'], text => { printed = text; });
      expect(JSON.parse(printed)).toEqual(schemaDocument(entry.name));
      expect(z.fromJSONSchema(JSON.parse(printed).input).safeParse(body).success).toBe(true);
      expect(input.safeParse(sample).success).toBe(true);
    } finally { request.remove(); }
  } finally { fixtureFile.remove(); }
});

it('validates the documented JSON write payload independently of trusted startup identity', () => {
  const payload = { project: 'i247', issue: '287', pr: '327', summary: 'Verified result' };
  const input = z.fromJSONSchema(schemaDocument('task-impl').input);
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
      const selectors = { config, project: 'example', role: 'reviewer', session: 'trusted' };
      let printed = ''; runCli([command, '--schema', '--config', config, '--project', 'example', '--role', 'reviewer'], text => { printed = text; });
      const schema = z.fromJSONSchema(JSON.parse(printed).input);
      const request = jsonFileFixture({ project: 'example', issue: '287', pr: '327', text: 'Evidence', verdict: 'ship' });
      try { expect(requestValues(command, { input: request.path, role: 'reviewer', session: 'trusted' }, [command], config).verdict).toBe('ship'); }
      finally { request.remove(); }
      for (const verdict of ['ship', 'block', 'approve', 'unexpected']) {
        const payload = { project: 'example', issue: '287', pr: '327', text: 'Evidence', verdict };
        const valid = ['ship', 'block'].includes(verdict);
        expect(schema.safeParse(payload).success).toBe(valid);
        expect(commandSchema(command, selectors).safeParse({ ...payload, ...selectors }).success).toBe(valid);
      }
    }
    expect(schemaDocument('decide', { project: 'missing' }, factory).input).toBeDefined();
    expect(schemaDocument('review', { project: 'example', role: 'missing' }, factory).input).toBeDefined();
    expect(schemaDocument('decide', { project: 'example' }, factory).input).toBeDefined();
    delete factory.githubReadiness;
    const unconfigured = verdictSchema('review', { project: 'example' }, factory)!;
    expect(unconfigured.safeParse('approve').success).toBe(true);
    expect(unconfigured.safeParse('ship').success).toBe(false);
  } finally { configFile.remove(); }
});

it('rejects invalid issue identifiers and unknown command names', () => {
  for (const value of ['0', '-1', '2.2', '9007199254740992']) expect(commandSchema('task-status').safeParse({ project: 'example', issue: value }).success).toBe(false);
  for (const command of ['missing', 'constructor', '__proto__']) expect(() => commandSchema(command)).toThrow('Unknown command');
});
