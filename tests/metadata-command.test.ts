import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { runMetadataMigration } from '../src/metadata-command.js';
import { nativeFixture, nativePage, nativeProcess, nativeRate, catalogFixture, nativeProjectFixture } from './native-fixture.js';

function setup() {
  const { temp, config, configPath } = nativeProjectFixture('metadata-command-');
  const values = { config: configPath, project: 'sample', role: 'coordinator', session: 'session', plan: `${temp.path}/plan.json` };
  const source = { id: 'issue-1', number: 1, body: 'Body.', state: 'OPEN', updatedAt: '2026-11-13T00:00:00Z', labels: { nodes: [], pageInfo: nativePage } };
  const catalog = catalogFixture();
  const process = nativeProcess(query => {
    if (query.includes('organization(')) return { organization: { issueFields: { nodes: [{ __typename: 'IssueFieldSingleSelect', id: catalog.field.id, name: 'Priority', options: catalog.field.options }], pageInfo: nativePage }, issueTypes: { nodes: catalog.types, pageInfo: nativePage } }, rateLimit: nativeRate };
    if (query.includes('issues(first:')) return { repository: { issues: { nodes: [source], pageInfo: nativePage } }, rateLimit: nativeRate };
    return query.includes('node(id:') ? { node: source, rateLimit: nativeRate } : { repository: { issue: nativeFixture() }, rateLimit: nativeRate };
  });
  const graphql = process.execute.getMockImplementation()!;
  process.execute.mockImplementation((command, args, options) => command === 'git' ? 'a'.repeat(40) : graphql(command, args, options));
  const output: string[] = [];
  const run = (extra: Record<string, string | boolean | undefined> = {}) => runMetadataMigration({ ...values, ...extra }, ['metadata-migrate'], text => output.push(text));
  return { temp, values, config, configPath, output, run, process };
}

it('defaults to a write-free dry run and applies only the same approved repository/config/digest', () => {
  const s = setup();
  try {
    s.run();
    const result = JSON.parse(s.output[0]);
    expect(result).toMatchObject({ dryRun: true, issues: 1, operations: 0, cleanup: [] });
    expect(s.process.calls.every(call => call.query.startsWith('query'))).toBe(true);
    s.run({ apply: true, digest: result.digest });
    expect(JSON.parse(s.output[1])).toMatchObject({ mode: 'apply', completed: 1 });
    s.run({ rollback: true, digest: result.digest });
    expect(JSON.parse(s.output[2]).mode).toBe('rollback');
    s.config.projects.sample.language = 'ru';
    writeFileSync(s.configPath, JSON.stringify(s.config));
    expect(() => s.run({ apply: true, digest: result.digest })).toThrow('repository/config changed');
  } finally { s.temp.remove(); }
});

it('requires trusted coordinator identity, complete inputs and explicit approval digest', () => {
  const s = setup();
  try {
    expect(() => s.run({ apply: true })).toThrow('approved dry-run digest');
    expect(() => s.run({ apply: true, rollback: true })).toThrow('mutually exclusive');
    expect(() => s.run({ role: 'implementer' })).toThrow('Only the configured coordinator');
    expect(() => s.run({ session: '' })).toThrow('requires config');
    expect(() => s.run({ plan: true })).toThrow('requires config');
    expect(() => s.run({ extra: 'value' })).toThrow('requires config');
    expect(() => runMetadataMigration(s.values, ['metadata-migrate', 'extra'], () => undefined)).toThrow('requires config');
  } finally { s.temp.remove(); }
});
