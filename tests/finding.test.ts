import { writeFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import * as findingTemplate from '../src/finding-template.js';
import { configuration } from './fixture.js';
import { execFileSync } from 'node:child_process';
import { runCli } from '../src/cli.js';
import { findingsProjection } from '../src/findings-projection.js';
import { temporaryDirectory } from './temp-directory.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const source = '## Evidence\n\nA race.\n\n## Impact\n\nLost work.\n\n## Immediate correction\n\nSerialize.\n\n## Permanent fix\n\nGuard writes.';
const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.useRealTimers(); });
function scenario() {
  const config = configuration();
  const workspace = temporaryDirectory('finding-');
  const [path, input] = ['config.json', 'finding.md'].map(name => `${workspace.path}/${name}`);
  cleanups.push(workspace.remove);
  writeFileSync(path, JSON.stringify(config));
  writeFileSync(input, source);
  const args = ['--config', path, '--project', 'sample', '--role', 'coordinator', '--session', 'thread', '--class', 'race', '--title', 'Race', '--input-file', input, 'finding'];
  const output: string[] = [];
  const gh = vi.mocked(execFileSync);
  gh.mockReset();
  let body = findingTemplate.renderFindingHeader('race', '2026-11-11', 4, '+', '#1') + '\n' + source + '\n';
  let exists = false;
  const issue = () => ({ number: 142, title: 'Race', body, updated_at: '2026-11-11T00:00:00Z', html_url: 'https://github.com/maddevsio/project-24-7/issues/142' });
  gh.mockImplementation((_cmd, argv, options) => {
    const endpoint = String(argv![1]);
    if (argv!.includes('POST')) {
      if (!endpoint.endsWith('/comments')) { body = JSON.parse(String((options as {input: string}).input)).body; exists = true; }
      return JSON.stringify(issue());
    }
    if (argv!.includes('PATCH')) { body = JSON.parse(String((options as {input: string}).input)).body; return '{}'; }
    if (endpoint === 'user') return JSON.stringify({ login: config.projects.sample.githubReadiness!.bodyWriter });
    if (endpoint.includes('labels=finding')) return JSON.stringify(exists ? [issue()] : []);
    if (endpoint.endsWith('/142')) return JSON.stringify(issue());
    return JSON.stringify({ number: Number(endpoint.split('/').at(-1)), state: 'closed' });
  });
  const run = (extra: string[] = [], base = args) => runCli([...base, ...extra], text => output.push(text));
  return { config, path, input, args, output, gh, run, issue, original: gh.getMockImplementation()!, setExists: () => { exists = true; } };
}
it('creates, then increments and appends to the same finding with merged fixes and JSON output', () => {
  const s = scenario();
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-11T00:00:00Z'));
  s.run(['--fixed-by', '#1', '--format', 'json']);
  expect(JSON.parse(s.output[0]).number).toBe(142);
  expect(s.issue().body).toContain('| race | 2026-11-11 | 1 | #1 |');
  s.run(['--fixed-by', '#2']);
  expect(s.issue().body).toContain('| race | 2026-11-11 | 2 | #1, #2 |');
  expect(s.output[1]).toContain('updated #142');
  expect(s.gh.mock.calls.filter(call => call[1]!.includes('POST'))).toHaveLength(2);
  expect(s.gh.mock.calls.at(-1)![2]).toMatchObject({ input: JSON.stringify({body: 'Occurrence 2\n\n' + source}) });
});
it('preserves lower-bound counts and existing fixes; creates compact text with no fixes', () => {
  const s = scenario(); s.setExists(); s.run();
  expect(s.issue().body).toContain('| 5+ | #1 |');
  const fresh = scenario(); fresh.run();
  expect(fresh.issue().body).toContain('| 1 | — |');
  fresh.run(); expect(fresh.issue().body).toContain('| 2 | — |');
  expect(fresh.output[0]).toContain('created #142');
});
it('refuses invalid class, identity, selectors, references and input before any write', () => {
  const s = scenario();
  const change = (flag: string, value: string) => s.args.map((arg, index) => index === s.args.indexOf(flag) + 1 ? value : arg);
  for (const flag of ['config', 'project', 'role', 'session', 'title', 'input-file']) expect(() => s.run([], s.args.filter((_, index) => index !== s.args.indexOf('--' + flag) && index !== s.args.indexOf('--' + flag) + 1))).toThrow('requires');
  for (const [flag, value, error] of [['class', 'unknown', 'class'], ['role', 'implementer', 'configured coordinator'], ['role', 'observer', 'Forbidden'], ['project', 'unknown', 'repository'], ['title', '', 'requires']]) expect(() => s.run([], change('--' + flag, value))).toThrow(error);
  expect(() => s.run(['extra'])).toThrow('requires');
  expect(() => s.run(['--fixed-by', '1'])).toThrow('references');
  writeFileSync(s.input, 'invalid'); expect(() => s.run()).toThrow('four nonempty');
  expect(s.gh.mock.calls).toEqual([]);
});
it('validates structural finding input and headers including legacy lower bounds', () => {
  expect(findingTemplate.findingText(source.replaceAll('\n', '\r\n'))).toBe(source);
  expect(findingTemplate.findingText(source.replace('A race.', '```\n## Example\n```\nA race.'))).toContain('Example');
  for (const text of ['x'.repeat(60001), source + '<!-- x -->', source.replace('A race.', ''), 'preamble\n' + source, source.replace('## Impact', '## Wrong'), source + '\n## Extra\nx']) expect(() => findingTemplate.findingText(text)).toThrow('four nonempty');
  for (const body of ['bad', findingTemplate.renderFindingHeader('race', '2026-11-11', Number.MAX_SAFE_INTEGER, '', '—')]) expect(() => findingTemplate.findingHeader(body)).toThrow('header');
});
it('refuses ambiguous matches, writer mismatch, concurrent changes and uncertain writes without automatic retries', () => {
  const s = scenario(); s.setExists();
  s.gh.mockImplementation((cmd, args, options) => String(args![1]).includes('labels=finding') ? JSON.stringify([s.issue(), s.issue()]) : s.original(cmd, args, options));
  expect(() => s.run()).toThrow('Multiple matching');
  s.gh.mockImplementation((cmd, args, options) => args![1] === 'user' ? '{"login":"wrong"}' : s.original(cmd, args, options));
  expect(() => s.run()).toThrow('sole body writer');
  s.gh.mockImplementation((cmd, args, options) => args![1] === 'repos/maddevsio/project-24-7/issues/142' ? '{"body":"changed"}' : s.original(cmd, args, options));
  expect(() => s.run()).toThrow('changed before');
  let reads = 0;
  s.gh.mockImplementation((cmd, args, options) => args![1] === 'repos/maddevsio/project-24-7/issues/142' && !args!.includes('PATCH') && ++reads === 2 ? '{"body":"changed"}' : s.original(cmd, args, options));
  expect(() => s.run()).toThrow('readback mismatch');
  s.gh.mockImplementation(() => { throw new Error('network'); }); s.gh.mockClear();
  expect(() => s.run()).toThrow('network'); expect(s.gh).toHaveBeenCalledTimes(1);
});
it('projects counts and conservative closing suggestions from board records', () => {
  const s = scenario();
  const now = Date.parse('2026-11-12T00:00:00Z');
  const record = { ...s.issue(), state: 'open', labels: [{name: 'finding'}] };
  const fixed = { ...record, number: 1, state: 'closed', labels: [] };
  const project = (at = now, records = [record, fixed]) => findingsProjection('maddevsio/project-24-7', at, records);
  expect(project()[0]).toMatchObject({ occurrences: '4+', fixes: ['#1'], suggestClosing: true });
  expect(project(now - 1)[0].suggestClosing).toBe(false);
  expect(s.gh).not.toHaveBeenCalled();
  for (const fixes of ['—', 'bad', 'other/repo#2', '#2']) {
    expect(project(now, [{...record, body: record.body.replace('#1', fixes)}])[0].suggestClosing).toBe(['other/repo#2', '#2'].includes(fixes));
  }
  expect(project(now, [record, {...fixed, state: 'open'}])[0].suggestClosing).toBe(false);
  expect(() => project(now, [{...record, body: null as unknown as string}])).toThrow('Malformed');
});
it('allows configured root authority and custom classes while refusing unknown repositories', () => {
  const s = scenario();
  s.config.roles.root = { profile: s.config.roles.coordinator.profile, permissions: ['github.update'] };
  s.config.projects.sample.findingClasses = ['custom'];
  writeFileSync(s.path, JSON.stringify(s.config));
  s.run([], s.args.map((arg, index) => index === s.args.indexOf('--role') + 1 ? 'root' : index === s.args.indexOf('--class') + 1 ? 'custom' : arg));
  expect(s.issue().body).toContain('| custom |');
  delete s.config.projects.sample.githubReadiness;
  writeFileSync(s.path, JSON.stringify(s.config));
  expect(() => s.run()).toThrow('repository');
});
it('ignores other titles, classes and pull requests when matching findings', () => {
  const s = scenario();
  s.gh.mockImplementation((cmd, args, options) => String(args![1]).includes('labels=finding') ? JSON.stringify([
    {...s.issue(), title: 'Other'}, {...s.issue(), body: s.issue().body.replace('| race |', '| stall |')}, {...s.issue(), pull_request: {}},
  ]) : s.original(cmd, args, options));
  s.run();
  expect(s.output[0]).toContain('created');
});
it('persists an increased count before an uncertain occurrence-comment failure and never retries automatically', () => {
  const s = scenario(); s.setExists();
  s.gh.mockImplementation((cmd, args, options) => {
    if (String(args![1]).endsWith('/comments')) throw new Error('comment transport failed');
    return s.original(cmd, args, options);
  });
  expect(() => s.run()).toThrow('comment transport failed');
  expect(s.issue().body).toContain('| 5+ |');
  expect(s.gh.mock.calls.filter(call => String(call[1]![1]).endsWith('/comments'))).toHaveLength(1);
  expect(s.output).toEqual([]);
});
