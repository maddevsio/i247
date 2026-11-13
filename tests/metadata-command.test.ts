import { runCli } from '../src/cli.js';
import { assertBudget } from './github-budget.js';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { runMetadataMigration } from '../src/metadata-command.js';
import { nativeFixture, nativePage, nativeProcess, nativeRate, catalogFixture, nativeProjectFixture } from './native-fixture.js';

function setup() {
  const { temp, config, configPath } = nativeProjectFixture('metadata-command-');
  const values = { config: configPath, project: 'example', role: 'coordinator', session: 'session', plan: `${temp.path}/plan.json`, format: 'json' };
  const source = { id: 'issue-1', number: 1, body: 'Body.', state: 'OPEN', updatedAt: '2026-11-13T00:00:00Z', labels: { nodes: [], pageInfo: nativePage } };
  const catalog = catalogFixture();
  const native = nativeFixture();
  const process = nativeProcess((query, variables) => {
    if (query.startsWith('mutation')) {
      if (Object.hasOwn(variables, 'body')) source.body = variables.body;
      else native.issueType = query.includes('issueTypeId:null') ? null : { id: 'task', name: 'Task' };
      return { change: { clientMutationId: null } };
    }
    if (query.includes('organization(')) return { organization: { issueFields: { nodes: [{ __typename: 'IssueFieldSingleSelect', id: catalog.field.id, name: 'Priority', options: catalog.field.options }], pageInfo: nativePage }, issueTypes: { nodes: catalog.types, pageInfo: nativePage } }, rateLimit: nativeRate };
    if (query.includes('issues(first:')) return { repository: { issues: { nodes: query.includes('blockedBy(') ? [native] : [source], pageInfo: nativePage } }, rateLimit: nativeRate };
    return query.includes('node(id:') ? { node: { ...source, repository: { nameWithOwner: 'org/repo' } }, rateLimit: nativeRate } : { repository: { issue: native }, rateLimit: nativeRate };
  });
  const graphql = process.execute.getMockImplementation()!;
  process.execute.mockImplementation((command, args, options) => command === 'git' ? 'a'.repeat(40) : graphql(command, args, options));
  const output: string[] = [];
  const run = (extra: Record<string, string | boolean | undefined> = {}) => runMetadataMigration({ ...values, ...extra }, ['metadata-migrate'], text => output.push(text));
  return { temp, values, config, configPath, output, run, process, source, catalog, native };
}

it('defaults to a write-free dry run and applies only the same approved repository/config/digest', () => withReadOnlyScenario(s => {
    assertBudget('native metadata migration dry run', () => s.run());
    const result = JSON.parse(s.output[0]);
    expect(result).toMatchObject({ dryRun: true, issues: 1, operations: 0, cleanup: [] });
    s.run({ apply: true, digest: result.digest });
    expect(JSON.parse(s.output[1])).toMatchObject({ mode: 'apply', completed: 1 });
    s.run({ rollback: true, digest: result.digest });
    expect(JSON.parse(s.output[2]).mode).toBe('rollback');
    s.config.projects.example.language = 'ru';
    writeFileSync(s.configPath, JSON.stringify(s.config));
    expect(() => s.run({ apply: true, digest: result.digest })).toThrow('repository/config changed');
}));

it('requires trusted coordinator identity, complete inputs and explicit approval digest', () => withReadOnlyScenario(s => {
    expect(() => s.run({ apply: true })).toThrow('approved dry-run digest');
    expect(() => s.run({ apply: true, rollback: true })).toThrow('mutually exclusive');
    expect(() => s.run({ role: 'implementer' })).toThrow('Only the configured coordinator');
    expect(() => s.run({ session: '' })).toThrow('requires config');
    expect(() => s.run({ plan: true })).toThrow('requires config');
    expect(() => s.run({ extra: 'value' })).toThrow('requires config');
    expect(() => runMetadataMigration(s.values, ['metadata-migrate', 'extra'], () => undefined)).toThrow('requires config');
}));

it('reports native conversions and source cleanup in the dry run without executing them', () => withReadOnlyScenario(s => {
    s.source.body = '| Field | Value |\n| --- | --- |\n| Parent | — |\n| Depends on | — |\n| Blocks | — |\n\nTask.';
    s.run();
    expect(JSON.parse(s.output[0])).toMatchObject({ dryRun: true, operations: 1, cleanup: [1] });
}));

it('executes only an approved conversion plan and compensates its native type and source on rollback', () => {
  const s = setup();
  try {
    const legacy = '| Field | Value |\n| --- | --- |\n| Parent | — |\n| Depends on | — |\n| Blocks | — |\n\nTask.';
    s.source.body = legacy;
    s.run();
    const digest = JSON.parse(s.output[0]).digest;
    expect(s.process.calls.every(call => call.query.startsWith('query'))).toBe(true);
    s.run({ apply: true, digest });
    expect(s.native.issueType?.name).toBe('Task');
    expect(s.source.body.trim()).toBe('Task.');
    s.run({ plan: `${s.temp.path}/post-apply.json` });
    expect(JSON.parse(s.output.at(-1)!)).toMatchObject({ dryRun: true, operations: 0, cleanup: [] });
    s.run({ rollback: true, digest });
    expect(s.native.issueType).toBeNull();
    expect(s.source.body).toBe(legacy);
    expect(JSON.parse(s.output.at(-1)!)).toMatchObject({ mode: 'rollback', completed: 2 });
  } finally { s.temp.remove(); }
});

it('refuses an approved plan after organization field/type definitions drift', () => withReadOnlyScenario(s => {
    s.run();
    const digest = JSON.parse(s.output[0]).digest;
    s.catalog.types[0].name = 'Renamed task type';
    expect(() => s.run({ apply: true, digest })).toThrow('definitions changed since dry run');
}));

it('renders the public migration dry run and an approved apply with cleanup and next action', () => {
  const s = setup();
  try {
    s.source.body = '| Field | Value |\n| --- | --- |\n| Parent | — |\n| Depends on | — |\n| Blocks | — |\n\nTask.';
    const flags = Object.entries({ ...s.values, format: 'text' }).flatMap(([key, value]) => ['--' + key, value]);
    runCli(['metadata-migrate', ...flags], text => s.output.push(text));
    expect(s.output[0]).toContain('metadata-migrate dry run');
    expect(s.output[0]).toContain('digest:');
    expect(s.output[0]).toContain('next:');
    expect(s.output[0]).toContain('cleanup: #1');
    s.run();
    s.run({ format: 'text', apply: true, digest: JSON.parse(s.output[1]).digest });
    expect(s.output[2]).toContain('metadata-migrate apply');
    expect(s.output[2]).toContain('completed: 2');
    expect(s.source.body.trim()).toBe('Task.');
  } finally { s.temp.remove(); }
});

function withReadOnlyScenario(run: (scenario: ReturnType<typeof setup>) => void) {
  const scenario = setup();
  try {
    run(scenario);
    expect(scenario.process.calls.every(call => call.query.startsWith('query'))).toBe(true);
  } finally { scenario.temp.remove(); }
}
