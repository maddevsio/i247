import { issueWriter, localFindingActor } from '../../src/findings/finding-authority.js';
import { assertBudget } from '../fixtures/github-budget.js';
import { writeFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import { localRecords } from '../../src/findings/local-store.js';
import { localFindingSchema, localObservationSchema } from '../../src/findings/local-records.js';
import { localFindingOutputSchema } from '../../src/findings/local-output.js';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';
import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { z } from 'zod';
import { commandSchema, schemaDocument } from '../../src/cli/command-schema.js';
import { requestValues } from '../../src/cli/cli-request.js';
import { runSynchronousCli } from '../fixtures/input/synchronous-cli.js';

const emittedFindingSchema = z.fromJSONSchema(schemaDocument('finding').input);

const evidence = 'Observed lost work in the triggering live path';
const outputSchema = z.fromJSONSchema(schemaDocument('finding').output);
const findingResultSchema = localFindingSchema.loose();
const operationsSchema = z.object({ input: z.object({ properties: z.object({ operation: z.object({ enum: z.array(z.string()) }) }) }) });
afterEach(() => vi.useRealTimers());

function scenario() {
  const s = initializedInstallation();
  s.config.githubReadiness!.testFixture = true;
  writeFileSync(s.file, JSON.stringify(s.config));
  const base = ['finding', '--config', s.file, '--role', 'coordinator', '--session', 'actual-worker'];
  const run = (args: string[]) => {
    let output = '';
    runSynchronousCli([...base, '--format', 'json', ...args], value => { output += value; });
    const result: unknown = JSON.parse(output);
    expect(outputSchema.safeParse(result).success).toBe(true);
    return result;
  };
  const finding = (args: string[]) => findingResultSchema.parse(run(args));
  const list = (args: string[] = []) => {
    const result = localFindingOutputSchema.parse(run(['--operation', 'list', ...args]));
    if (!('status' in result) || result.status !== 'observed') throw new Error('Expected an observed findings list');
    return result;
  };
  const create = () => finding(['--class', 'race', '--title', 'Lost update', '--text', evidence]);
  return { ...s, base, run, finding, list, create };
}

it('creates canonical entities, appends evidence and queries the same local findings without GitHub', () => {
  const s = scenario(), before = s.store.read(), record = assertBudget('create local finding without GitHub', () => s.create());
  expect(record).toMatchObject({ kind: 'finding', status: 'open', title: 'Lost update', class: 'race' });
  expect(record.id).toMatch(/^F-/);
  const observation = localObservationSchema.parse(s.run(['--operation', 'observe', '--text', 'Unclassified signal', '--finding-ids', record.id]));
  expect(observation).toMatchObject({ classification: 'unknown', observedAt: null, findings: [record.id] });
  s.run(['--operation', 'occurrence', '--id', record.id, '--text', 'Recurred', '--fixed-by', '#753']);
  const listed = s.list(['--class', 'race', '--source', 'local:']);
  expect(listed.counts).toMatchObject({ total: 1, repeated: 1, unresolved: 1, unknownObservationTimes: 1 });
  expect(listed.items[0].history.map(event => event.type)).toEqual(['created', 'occurrence']);
  expect(s.run(['--operation', 'show', '--id', observation.id, '--entity', 'observation'])).toEqual(observation);
  expect(s.run(['--operation', 'show', '--id', record.id])).toMatchObject({ fixes: ['#753'], verification: null });
  expect(s.store.read()).toEqual(before);
  expect(localRecords(s.config).findings).toHaveLength(1);
});

it('requires evidence and runtime verification, preserves history and reopens on recurrence', () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-17T00:00:00.000Z'));
  const s = scenario(), record = s.create();
  const status = (value: string, text = evidence) => s.finding(['--operation', 'status', '--id', record.id, '--status', value, '--text', text]);
  expect(() => status('closed')).toThrow('transition');
  status('fixing'); status('verifying');
  expect(() => status('closed')).toThrow('24 hours');
  vi.setSystemTime(new Date('2026-11-18T00:00:00.000Z'));
  expect(status('closed').status).toBe('closed');
  expect(() => status('fixing')).toThrow('occurrence to reopen');
  const reopened = s.finding(['--operation', 'occurrence', '--id', record.id, '--text', 'Actual recurrence']);
  expect(reopened).toMatchObject({ status: 'open', verification: null });
  expect(reopened.history).toHaveLength(5);
  expect(() => status('fixing', '')).toThrow('text:');
});

it('updates explicit fields and fix links while retaining source text and unknown observations', () => {
  const s = scenario(), record = s.create();
  const updated = s.finding(['--operation', 'update', '--id', record.id, '--title', 'Corrected title', '--problem', 'Actual failure',
    '--class', 'contract', '--fixed-by', 'maddevsio/i247#753', '--next-verification', 'Exercise installed path', '--text', 'Correction evidence']);
  expect(updated).toMatchObject({ title: 'Corrected title', problem: 'Actual failure', class: 'contract', fixes: ['maddevsio/i247#753'], nextVerification: 'Exercise installed path' });
  expect(updated.sources).toEqual(record.sources);
  expect(updated.history).toHaveLength(2);
  expect(s.list(['--min-age-hours', '24']).items).toEqual([]);
  expect(() => s.run(['--operation', 'observe', '--text', evidence, '--finding-ids', 'missing'])).toThrow('Unknown linked');
});

it('enforces local capability and trusted identity including renamed roles without GitHub permissions', () => {
  const s = scenario();
  renameRoles(s.config);
  s.config.roles.steward.permissions = ['finding.write'];
  writeFileSync(s.file, JSON.stringify(s.config));
  expect(s.run(['--role', 'steward', '--class', 'race', '--title', 'Race', '--text', evidence])).toHaveProperty('kind', 'finding');
  s.config.roles.steward.permissions = [];
  writeFileSync(s.file, JSON.stringify(s.config));
  expect(() => s.run(['--role', 'steward', '--class', 'race', '--title', 'Race', '--text', evidence])).toThrow('Forbidden: finding.write');
  expect(s.run(['--role', 'steward', '--operation', 'list'])).toHaveProperty('status', 'observed');
  expect(() => s.run(['--role', 'missing', '--operation', 'list'])).toThrow('configured role');
});

it('exposes local operations through help/schema and reports missing state as unknown', async () => {
  const s = scenario(); let output = '';
  await runCli(['finding', '--schema'], value => { output += value; });
  expect(operationsSchema.parse(JSON.parse(output)).input.properties.operation.enum).toContain('observe');
  const record = s.create();
  expect(() => s.run(['--operation', 'show', '--id', record.id, '--entity', 'observation'])).toThrow('Unknown local');
  expect(() => s.run(['--operation', 'show'])).toThrow('--id');
  expect(() => s.run(['--operation', 'update', '--id', 'missing', '--text', evidence])).toThrow('Unknown local');
  s.config.state.directory = s.temp.path + '/absent'; writeFileSync(s.file, JSON.stringify(s.config));
  expect(s.run(['--operation', 'list'])).toMatchObject({ status: 'unknown', counts: null });
  expect(() => s.run(['--operation', 'show', '--id', record.id])).toThrow('Local findings unknown');
  expect(() => s.create()).toThrow('missing or uninitialized');
});

it('accepts evidence files and human output and refuses contradictory inputs', async () => {
  const s = scenario(), file = s.temp.path + '/evidence.md'; writeFileSync(file, evidence);
  let output = '';
  await runCli([...s.base, '--class', 'race', '--title', 'Race', '--input-file', file], value => { output += value; });
  expect(output).toContain('finding recorded F-');
  await runCli([...s.base, '--operation', 'list'], value => { output += value; });
  expect(output).toContain('unresolved: 1');
  for (const args of [ ['--text', evidence, '--input-file', file], ['--operation', 'update', '--entity', 'observation'],
    ['--class', 'invalid'], ['--class', ' '], ['extra'], ['--operation', 'create', '--class', 'race', '--text', evidence] ]) {
    expect(() => s.run(args)).toThrow();
  }
});

it('uses stable-ID status requests in flags and JSON and requires evidence before lifecycle writes', async () => {
  const s = scenario(), record = s.create();
  const payload = { operation: 'status', id: record.id, status: 'fixing', text: evidence };
  const trusted = { config: s.file, role: 'coordinator', session: 'actual-worker', format: 'json' };
  expect(emittedFindingSchema.safeParse(payload).success).toBe(true);
  expect(commandSchema('finding').safeParse({ ...trusted, ...payload }).success).toBe(true);
  const file = s.temp.path + '/status.json'; writeFileSync(file, JSON.stringify(payload));
  expect(requestValues('finding', { ...trusted, input: file }, ['finding'])).toEqual(requestValues('finding', { ...trusted, ...payload }, ['finding']));
  expect(() => s.run(['--operation', 'status', '--id', record.id, '--status', 'fixing'])).toThrow('requires evidence');
  expect(localRecords(s.config).findings[0]).toEqual(record);
  let output = '';
  const startupFlags = Object.entries(trusted).flatMap(([key, value]) => [`--${key}`, value]);
  await runCli(['finding', ...startupFlags, '--input', file], text => { output += text; });
  expect(JSON.parse(output)).toMatchObject({ id: record.id, status: 'fixing' });
  expect(localRecords(s.config).findings[0].history.at(-1)).toMatchObject({ type: 'status', evidence, status: 'fixing' });
});

it('binds local reads to project and actual session while keeping issue creation authority separate', () => {
  const s = scenario(), values = { config: s.file, project: s.config.id, role: 'coordinator', session: 'actual' };
  expect(() => localFindingActor({ ...values, project: 'foreign' }, false)).toThrow('project identity mismatch');
  expect(() => localFindingActor({ ...values, session: ' ' }, false)).toThrow('actual session');
  expect(issueWriter(values, 'task.create')).toMatchObject({ role: 'coordinator', readiness: s.config.githubReadiness });
});

it('renders stale findings and known or unknown observation times and reports unavailable evidence files', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-17T00:00:00.000Z'));
  const s = scenario(), record = s.create();
  s.run(['--operation', 'observe', '--text', 'Time not observed']);
  s.run(['--operation', 'observe', '--text', 'Timestamp observed', '--observed-at', new Date().toISOString()]);
  vi.setSystemTime(new Date('2026-11-18T00:00:00.000Z'));
  let output = '';
  await runCli([...s.base, '--operation', 'list'], text => { output += text; });
  expect(output).toContain(`${record.id} open · race · Lost update · occurrences: 1 · stale`);
  expect(output).toContain('unknown · time unknown · Time not observed');
  expect(output).toContain('unknown · 2026-11-17T00:00:00.000Z · Timestamp observed');
  expect(() => s.run(['--class', 'race', '--title', 'Lost update', '--input-file', s.temp.path + '/missing.md'])).toThrow('ENOENT');
});

it('selects recurring findings by later evidence provenance without losing the original source or history', () => {
  const s = scenario();
  const record = s.finding(['--class', 'race', '--title', 'Lost update', '--text', evidence, '--source', 'original-source']);
  s.run(['--operation', 'occurrence', '--id', record.id, '--source', 'recurrence-source', '--text', 'Evidence B']);
  const selected = s.list(['--source', 'recurrence-source']);
  expect(selected).toMatchObject({ status: 'observed', counts: { total: 1, unresolved: 1, repeated: 1 } });
  expect(selected.items[0]).toMatchObject({ id: record.id, sources: record.sources });
  expect(selected.items[0].history.at(-1)).toMatchObject({ type: 'occurrence', source: 'recurrence-source', evidence: 'Evidence B' });
  expect(s.list(['--source', 'original-source']).items[0].id).toBe(record.id);
  expect(s.list(['--source', 'unrelated-source']).counts.total).toBe(0);
});
