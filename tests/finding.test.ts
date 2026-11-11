import { writeFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { findingHeader, findingText, renderFindingHeader } from '../src/finding-template.js';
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
  let body = renderFindingHeader('race', '2026-11-11', 4, '+', '#1') + '\n' + source + '\n';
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
  return { config, path, input, args, output, gh, run, issue, setExists: () => { exists = true; } };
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
  expect(findingText(source.replaceAll('\n', '\r\n'))).toBe(source);
  expect(findingText(source.replace('A race.', '```\n## Example\n```\nA race.'))).toContain('Example');
  for (const text of ['x'.repeat(60001), source + '<!-- x -->', source.replace('A race.', ''), 'preamble\n' + source, source.replace('## Impact', '## Wrong'), source + '\n## Extra\nx']) expect(() => findingText(text)).toThrow('four nonempty');
  for (const body of ['bad', renderFindingHeader('race', '2026-11-11', Number.MAX_SAFE_INTEGER, '', '—')]) expect(() => findingHeader(body)).toThrow('header');
});
it('refuses ambiguous matches, writer mismatch, concurrent changes and uncertain writes without automatic retries', () => {
  const s = scenario(); s.setExists();
  const original = s.gh.getMockImplementation()!;
  s.gh.mockImplementation((cmd, args, options) => String(args![1]).includes('labels=finding') ? JSON.stringify([s.issue(), s.issue()]) : original(cmd, args, options));
  expect(() => s.run()).toThrow('Multiple matching');
  s.gh.mockImplementation((cmd, args, options) => args![1] === 'user' ? '{"login":"wrong"}' : original(cmd, args, options));
  expect(() => s.run()).toThrow('sole body writer');
  s.gh.mockImplementation((cmd, args, options) => args![1] === 'repos/maddevsio/project-24-7/issues/142' ? '{"body":"changed"}' : original(cmd, args, options));
  expect(() => s.run()).toThrow('changed before');
  let reads = 0;
  s.gh.mockImplementation((cmd, args, options) => args![1] === 'repos/maddevsio/project-24-7/issues/142' && !args!.includes('PATCH') && ++reads === 2 ? '{"body":"changed"}' : original(cmd, args, options));
  expect(() => s.run()).toThrow('readback mismatch');
  s.gh.mockImplementation(() => { throw new Error('network'); }); s.gh.mockClear();
  expect(() => s.run()).toThrow('network'); expect(s.gh).toHaveBeenCalledTimes(1);
});
it('projects findings, counts, fixes and conservative 24-hour closing suggestions', () => {
  const s = scenario(); s.setExists();
  const now = Date.parse('2026-11-12T00:00:00Z');
  expect(findingsProjection('maddevsio/project-24-7', now)[0]).toMatchObject({ occurrences: '4+', fixes: ['#1'], suggestClosing: true });
  expect(findingsProjection('maddevsio/project-24-7', now - 1)[0].suggestClosing).toBe(false);
  const original = s.gh.getMockImplementation()!;
  for (const fixes of ['—', 'bad', 'other/repo#2']) {
    s.gh.mockImplementation((cmd, args, options) => String(args![1]).includes('labels=finding') ? JSON.stringify([{...s.issue(), body: s.issue().body.replace('#1', fixes)}, {...s.issue(), pull_request: {}}]) : original(cmd, args, options));
    expect(findingsProjection('maddevsio/project-24-7', now)[0].suggestClosing).toBe(fixes === 'other/repo#2');
  }
  s.gh.mockImplementation((cmd, args, options) => String(args![1]).endsWith('/1') ? '{"state":"open"}' : original(cmd, args, options));
  expect(findingsProjection('maddevsio/project-24-7', now)[0].suggestClosing).toBe(false);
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
  const original = s.gh.getMockImplementation()!;
  s.gh.mockImplementation((cmd, args, options) => String(args![1]).includes('labels=finding') ? JSON.stringify([
    {...s.issue(), title: 'Other'}, {...s.issue(), body: s.issue().body.replace('| race |', '| stall |')}, {...s.issue(), pull_request: {}},
  ]) : original(cmd, args, options));
  s.run();
  expect(s.output[0]).toContain('created');
});
it('persists an increased count before an uncertain occurrence-comment failure and never retries automatically', () => {
  const s = scenario(); s.setExists();
  const original = s.gh.getMockImplementation()!;
  s.gh.mockImplementation((cmd, args, options) => {
    if (String(args![1]).endsWith('/comments')) throw new Error('comment transport failed');
    return original(cmd, args, options);
  });
  expect(() => s.run()).toThrow('comment transport failed');
  expect(s.issue().body).toContain('| 5+ |');
  expect(s.gh.mock.calls.filter(call => String(call[1]![1]).endsWith('/comments'))).toHaveLength(1);
  expect(s.output).toEqual([]);
});
