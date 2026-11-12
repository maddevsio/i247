import { runTaskNew } from '../src/task-new.js';
import { literalText } from './literal-text.js';
import * as files from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { runCli } from '../src/cli.js';
import * as markdown from '../src/markdown-source.js';
import { temporaryDirectory } from './temp-directory.js';
import { configuration, actors } from './fixture.js';
import { githubFixture, bodyTime } from './github-fixture.js';
import { readBodyState } from '../src/github-body.js';
import * as mutations from '../src/github-update.js';
import { execFileSync } from 'node:child_process';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); vi.useRealTimers(); });
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

const quality = '- [ ] **AC-02** — make check and CI check are green on the head SHA; independent review.';
const source = `## Problem / goal\n\nCreate bounded tasks.\n\n## In scope\n\n- Validation.\n\n## Out of scope\n\n- Migration.\n\n## Acceptance criteria\n\n- [ ] **AC-01** — Validates input.\n${quality}\n`;

function scenario() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(bodyTime));
  const temp = temporaryDirectory('task-new-');
  cleanups.push(() => temp.remove());
  const input = `${temp.path}/task.md`;
  const configPath = `${temp.path}/config.json`;
  const config = configuration();
  files.writeFileSync(configPath, JSON.stringify(config));
  files.writeFileSync(input, source);
  const output: string[] = [];
  const args = ['--config', configPath, '--project', 'sample', '--role', 'coordinator', '--session', 'actual-thread', '--title', 'New task', '--priority', 'high', '--format', 'json', '--input-file', input, 'task-new'];
  const textArgs = args.map(arg => arg === 'json' ? 'text' : arg);
  const run = (extra: string[] = [], base = args) => runCli([...base, ...extra], text => output.push(text));
  const own = (extra: Record<string, string | boolean | undefined> = {}) => runTaskNew({ config: configPath, project: 'sample', role: 'coordinator', session: 'actual-thread', title: 'New task', priority: 'high', format: 'json', 'input-file': input, ...extra }, ['task-new'], text => output.push(text));
  const gh = vi.mocked(execFileSync);
  gh.mockReset();
  let savedBody = '';
  gh.mockImplementation((_cmd, args, options) => {
    if (args!.includes('--paginate')) return '';
    if (args!.includes('PATCH')) { savedBody = JSON.parse(String((options as { input: string }).input)).body; return '{}'; }
    if (String(args![1]).endsWith('/issues/90')) return JSON.stringify({ body: savedBody });
    if (args!.includes('POST')) { savedBody = JSON.parse(String((options as { input: string }).input)).body; return JSON.stringify({ number: 90, html_url: 'https://github.com/maddevsio/project-24-7/issues/90', body: savedBody }); }
    const number = Number(String(args![1]).split('/').at(-1));
    return JSON.stringify({ number, state: 'closed' });
  });
  return { input, configPath, config, output, args, textArgs, run, own, gh };
}

it('renders the exact template, resolves all links once, creates a ready issue and emits JSON', () => {
  const s = scenario();
    s.own({ parent: '#1', depends: '#1,#2', blocks: '#3' });
    expect(s.gh).toHaveBeenCalledTimes(8);
    expect(s.gh).toHaveBeenCalledWith('gh', ['api', '--paginate', '--jq', '.[]', 'repos/maddevsio/project-24-7/issues?state=open&per_page=100'], expect.objectContaining({ encoding: 'utf8' }));
    const created = JSON.parse(s.output[0]);
    expect(created).toEqual({ issue: 90, url: 'https://github.com/maddevsio/project-24-7/issues/90', label: 'ready', repository: 'maddevsio/project-24-7', next: 'Read task-status for the created issue before assigning work.' });
    const post = s.gh.mock.calls.find(call => call[1]!.includes('POST'))!;
    const payload = JSON.parse(String((post[2] as { input: string }).input));
    expect(payload.labels).toEqual(['ready', 'priority:high']);
    const body = payload.body;
    expect(markdown.requirementsText(body)).toBe(('| Field | Value |\n| --- | --- |\n| Parent | #1 |\n| Depends on | #1, #2 |\n| Blocks | #3 |\n\n' + source).trim());
    const started = readBodyState(body, created.url)!;
    expect(started.requests[0].command).toMatchObject({ verb: 'task-new', issue: 0, sessionId: 'actual-thread', startedAt: new Date(bodyTime).toISOString(), finishedAt: null, exit: null });
    const patch = s.gh.mock.calls.find(call => call[1]!.includes('PATCH'))!;
    const completed = readBodyState(JSON.parse(String((patch[2] as { input: string }).input)).body, created.url)!;
    expect(completed.requests[0].command).toMatchObject({ issue: 90, exit: 0, finishedAt: new Date(bodyTime).toISOString() });
});

it('dry run never writes; dependencies alone determine waiting, no dependencies means ready', () => {
  const s = scenario();
    s.gh.mockReturnValue(JSON.stringify({ number: 2, state: 'open' }));
    s.own({ 'dry-run': true, depends: '#2' });
    expect(JSON.parse(s.output[0])).toEqual({ dryRun: true, label: 'waiting', repository: 'maddevsio/project-24-7', next: 'Inspect the body below; run without DRY_RUN=1 to create the issue.' });
    s.own({ 'dry-run': true, blocks: '#2' });
    expect(JSON.parse(s.output[1]).label).toBe('ready');
    s.own({ 'dry-run': true });
    expect(JSON.parse(s.output[2])).toEqual({ dryRun: true, label: 'ready', repository: 'maddevsio/project-24-7', next: 'Inspect the body below; run without DRY_RUN=1 to create the issue.' });
    expect(s.gh).toHaveBeenCalledTimes(2);
    expect(s.gh.mock.calls.every(call => !call[1]!.includes('POST'))).toBe(true);
});

it('rejects malformed template and AC codes before any GitHub read or write', () => {
  const s = scenario();
    const invalid: [string, string][] = [
      [source.replace('## In scope', '## Wrong'), 'Expected section 2'],
      [source.replace('- Validation.', ''), 'Empty section: In scope'],
      [source + '\n## Extra\ntext', 'exactly four'],
      ['Preamble\n' + source, 'no header or preamble'],
      [source.replace('**AC-02**', '**AC-01**'), 'expected unchecked **AC-02**'],
      [source.replace('**AC-01**', 'AC-01'), 'expected unchecked **AC-01**'],
      [source.replace(quality, '- [ ] **AC-02** — Tests pass.'), 'Final quality criterion'],
      [source.replace('green', 'passing'), 'green checks'],
      [source.replace('head SHA', 'branch'), 'Final quality criterion'],
      [source.replace('CI check', 'CI build'), 'Final quality criterion'],
      [source.replace('- [ ] **AC-01** — Validates input.\n' + quality, '```\nfake\n```'), 'unchecked AC-NN'],
      [source.replace('- [ ] **AC-01** — Validates input.', '```\n- [ ] **AC-01** — Fake\n```'), 'expected unchecked **AC-01**'],
      [source + '<!-- hidden -->', 'HTML comments'],
      ['x'.repeat(60001), '60000 bytes'],
      [source.replace('- [ ] **AC-01** — Validates input.\n' + quality, ''), 'Empty section'],
    ];
    for (const [text, error] of invalid) {
      files.writeFileSync(s.input, text);
      expect(() => s.run()).toThrow(error);
    }
    expect(s.gh).not.toHaveBeenCalled();
});

it('rejects bad selectors, identity, project, title and references before writes', () => {
  const s = scenario();
    for (const option of ['config', 'project', 'role', 'session', 'title', 'input-file']) {
      expect(() => s.run([], s.args.filter((_, index) => index !== s.args.indexOf(`--${option}`) && index !== s.args.indexOf(`--${option}`) + 1))).toThrow('requires');
    }
    const change = (flag: string, value: string) => s.args.map((arg, index) => index === s.args.indexOf(flag) + 1 ? value : arg);
    for (const [args, error] of [
      [change('--role', 'observer'), 'Forbidden'], [change('--role', 'implementer'), 'coordinator'],
      [change('--project', 'unknown'), 'repository'], [change('--title', '   '), 'Title'],
      [change('--title', 'x'.repeat(257)), 'Title'], [change('--title', 'a\nb'), 'Title'],
    ] as [string[], string][]) expect(() => s.run([], args)).toThrow(error);
    for (const extra of [['extra'], ['--db', 'state']]) expect(() => s.run(extra)).toThrow('requires');
    for (const [flag, value] of [['parent', '#1,#2'], ['depends', '#1,#1'], ['blocks', '1'], ['depends', '#9007199254740992']]) expect(() => s.run([`--${flag}`, value])).toThrow(/references|parents/);
    delete s.config.projects.sample.githubReadiness;
    files.writeFileSync(s.configPath, JSON.stringify(s.config));
    expect(() => s.run()).toThrow('repository');
    expect(s.gh).not.toHaveBeenCalled();
});

it('fails closed for unknown dependencies, PRs, invalid states and uncertain creation without retries', () => {
  const s = scenario();
    for (const response of ['not json', JSON.stringify({ number: 99, state: 'closed' }), JSON.stringify({ number: 1, state: 'closed', pull_request: {} }), JSON.stringify({ number: 1, state: 'unknown' })]) {
      s.gh.mockReturnValue(response);
      expect(() => s.run(['--depends', '#1'])).toThrow(/resolve|Invalid issue/);
    }
    s.gh.mockImplementation(() => { throw new Error('network failure'); });
    expect(() => s.run(['--depends', '#1'])).toThrow('Cannot resolve issue #1');
    s.gh.mockClear();
    expect(() => s.run()).toThrow('network failure');
    expect(s.gh).toHaveBeenCalledTimes(1);
    expect(s.output).toEqual([]);
});

it('normalizes CRLF and leaves fenced examples outside structural validation', () => {
  const s = scenario();
    files.writeFileSync(s.input, source.replace('- Validation.', '```\n## Example\n```\n- Validation.').replaceAll('\n', '\r\n'));
    s.run(['--dry-run'], s.textArgs);
    expect(s.output[0].split('\n\n').slice(1).join('\n\n')).not.toContain('\r');
});

it('localizes Russian fields and headings, accepts English fallback, and falls back for unknown locales', () => {
  const s = scenario();
    s.config.projects.sample.language = 'ru';
    files.writeFileSync(s.configPath, JSON.stringify(s.config));
    s.run(['--dry-run'], s.textArgs);
    const body: string = s.output[0].split('\n\n').slice(1).join('\n\n');
    expect(body).toContain('| Поле | Значение |\n| --- | --- |\n| Родитель | — |\n| Зависит от | — |\n| Блокирует | — |');
    const sections = ['Проблема / цель', 'Входит в задачу', 'Не входит в задачу', 'Критерии готовности'];
    for (const heading of sections) expect(body).toContain(`## ${heading}`);
    expect(markdown.requirementsText(body)).toBe(body.trim());
    files.writeFileSync(s.input, body.slice(body.indexOf('## ')).replace(quality, '- [ ] **AC-02** — make check и CI check зелёные на head SHA; независимое ревью.'));
    s.run(['--dry-run'], s.textArgs);
    expect(s.output[1].split('\n\n').slice(1).join('\n\n')).toContain('независимое ревью');
    s.config.projects.sample.language = 'fr';
    files.writeFileSync(s.configPath, JSON.stringify(s.config));
    files.writeFileSync(s.input, source);
    s.run(['--dry-run'], s.textArgs);
    expect(s.output[2].split('\n\n').slice(1).join('\n\n')).toContain('| Field | Value |');
});

it.each(['en', 'ru'])('assigns a generated %s task through the owning harness and retains requirements on retry', language => {
  const s = scenario();
  s.config.projects.sample.language = language;
  files.writeFileSync(s.configPath, JSON.stringify(s.config));
  s.run(['--dry-run'], s.textArgs);
  const body: string = s.output[0].split('\n\n').slice(1).join('\n\n');
  const fixture = githubFixture();
  fixture.issues.get(18)!.body = body;
  const operation = { action: 'assign', projectId: 'sample', issue: 18, expectedVersion: 0, requestId: 'new-task-assignment',
    targetId: 'new-owner', targetOwner: 'new-worker', targetRole: 'implementer', targetSession: 'new-task-thread',
    targetReference: 't3-thread://v2/test/new-task-thread', scope: ['SCOPE'] };
  const clock = () => new Date(bodyTime);
  expect(mutations.updateGithubTask(fixture.config, actors.coordinator, operation, clock)).toMatchObject({ status: 'recorded' });
  const before = fixture.state(18).requirements;
  expect(before.snapshot).toBe(body.trim());
  expect(fixture.state(18).assignment?.sessionId).toBe('new-task-thread');
  mutations.updateGithubTask(fixture.config, actors.coordinator, operation, clock);
  expect(fixture.state(18).requirements).toEqual(before);
  fixture.ciSpy.mockRestore();
});

it('defaults to compact text for creation and includes the complete body in dry-run text', () => {
  const s = scenario();
  const args = s.args.filter((value, index) => value !== '--format' && s.args[index - 1] !== '--format');
  s.run([], args);
  expect(s.output[0]).toContain('task-new created');
  expect(s.output[0]).toContain('https://github.com/maddevsio/project-24-7/issues/90');
  expect(s.output[0]).toContain('label: ready');
  s.run(['--dry-run'], args);
  expect(s.output[1]).toContain('task-new validated (dry run)');
  expect(s.output[1]).toContain(source);
  expect(s.output[1]).toContain('labels: ready');
});

it('creates backlog regardless of dependency readiness and rejects state outside the enumeration before reads', () => {
  const s = scenario();
  for (const value of ['', 'true']) expect(() => s.run(['--state', value])).toThrow('STATE must be auto or backlog');
  expect(s.gh).not.toHaveBeenCalled();
  s.run(['--state', 'backlog']);
  expect(JSON.parse(s.output[0]).label).toBe('backlog');
  s.gh.mockReturnValue(JSON.stringify({ number: 2, state: 'open' }));
  s.run(['--dry-run', '--depends', '#2', '--state', 'backlog']);
  expect(JSON.parse(s.output[1]).label).toBe('backlog');
  s.run(['--dry-run', '--state', 'auto']);
  expect(JSON.parse(s.output[2]).label).toBe('ready');
});

it('publishes literal title and body text from the environment and input file', () => {
  const s = scenario();
  const title = literalText.replaceAll('\n', ' ');
  vi.stubEnv('TITLE', title);
  try {
    files.writeFileSync(s.input, source.replace('Create bounded tasks.', literalText));
    const at = s.args.indexOf('--title');
    s.run(['--make-env'], s.args.filter((_, i) => i !== at && i !== at + 1));
    const created = s.gh.mock.calls.find(([, args]) => args!.includes('POST'))!;
    const payload = JSON.parse(String((created[2] as { input: string }).input));
    expect(payload.title).toBe(title);
    expect(payload.body).toContain(literalText);
  } finally { vi.unstubAllEnvs(); }
});

it('retains the unfinished creation receipt on completion failure and never repeats POST', () => {
  const s = scenario();
  s.gh.mockReturnValueOnce('').mockImplementationOnce((_cmd, _args, options) => JSON.stringify({ number: 90, html_url: 'https://github.com/maddevsio/project-24-7/issues/90', body: JSON.parse(String((options as { input: string }).input)).body }))
    .mockImplementationOnce(() => { throw new Error('uncertain completion'); });
  expect(() => s.run()).toThrow('uncertain completion');
  expect(s.gh.mock.calls.filter(call => call[1]!.includes('POST'))).toHaveLength(1);
  const initial = JSON.parse(String((s.gh.mock.calls[1][2] as { input: string }).input)).body;
  expect(readBodyState(initial, 'https://github.com/maddevsio/project-24-7/issues/90')!.requests[0].command!.finishedAt).toBeNull();
  const create = () => s.gh.mockReturnValueOnce('').mockImplementationOnce((_cmd, _args, options) => JSON.stringify({ number: 90, html_url: 'https://github.com/maddevsio/project-24-7/issues/90', body: JSON.parse(String((options as { input: string }).input)).body }));
  create().mockReturnValueOnce(JSON.stringify({ body: 'changed' }));
  expect(() => s.run()).toThrow('changed before receipt completion');
  create().mockImplementationOnce(() => JSON.stringify({ body: JSON.parse(String((s.gh.mock.calls.at(-2)![2] as { input: string }).input)).body })).mockReturnValueOnce('{}').mockReturnValueOnce(JSON.stringify({ body: 'changed' }));
  expect(() => s.run()).toThrow('receipt readback mismatch');
});

it('ignores blank lines and refuses malformed JSON lines before creation', () => {
  const s = scenario();
  s.gh.mockReturnValueOnce('\n  \n');
  s.run();
  expect(JSON.parse(s.output[0]).issue).toBe(90);
  s.gh.mockClear();
  s.gh.mockReturnValueOnce(JSON.stringify({ title: 'Other', body: '' }) + '\nnot json\n');
  expect(() => s.run()).toThrow(SyntaxError);
  expect(s.gh).toHaveBeenCalledTimes(1);
});

it('accepts the rendered optional header and refuses mismatches before GitHub access', () => {
  const s = scenario();
  s.run(['--dry-run'], s.textArgs);
  const body = s.output[0].split('\n\n').slice(1).join('\n\n');
  files.writeFileSync(s.input, body);
  s.run(['--dry-run'], s.textArgs);
  expect(s.output[1].split('\n\n').slice(1).join('\n\n')).toBe(body);
  files.writeFileSync(s.input, body.replace('| Parent | — |', '| Parent | #1 |'));
  expect(() => s.run(['--dry-run'])).toThrow('must match');
  expect(s.gh).not.toHaveBeenCalled();
});

it.each([false, true])('edits a task-new creation before its first assignment with header=%s', header => {
  const s = scenario();
  s.run();
  const patch = s.gh.mock.calls.find(call => call[1]!.includes('PATCH'))!;
  const created = JSON.parse(String((patch[2] as { input: string }).input)).body;
  const fixture = githubFixture();
  fixture.issues.get(8)!.body = created.replaceAll('/issues/90', '/issues/8');
  files.writeFileSync(s.configPath, JSON.stringify(fixture.config));
  files.writeFileSync(s.input, header ? markdown.requirementsText(created) : source);
  const output: string[] = [];
  runCli(['task-edit', '--config', s.configPath, '--project', 'sample', '--role', 'coordinator', '--session', 'actual-thread', '--issue', '8', '--input-file', s.input, '--format', 'json'], text => output.push(text));
  expect(fixture.state().assignment).toBeNull();
  expect(fixture.state().requests.at(-1)!.command).toMatchObject({ verb: 'task-edit', exit: 0 });
  expect(markdown.requirementsText(JSON.parse(output[0]).body)).toBe(markdown.requirementsText(created));
  fixture.ciSpy.mockRestore();
});

it('refuses malformed YAML configuration and missing section headings', () => {
  const s = scenario();
  files.writeFileSync(s.input, '');
  expect(() => s.run()).toThrow('found end of input');
  files.writeFileSync(s.configPath, 'projects: [');
  expect(() => s.run()).toThrow('Invalid config:');
  files.writeFileSync(s.configPath, '{}');
  expect(() => s.run()).toThrow();
  expect(s.gh).not.toHaveBeenCalled();
});

it('recovers an issue created before an uncertain POST response by the existing digest', () => {
  const s = scenario();
  const transport = s.gh.getMockImplementation()!;
  let created: { number: number; html_url: string; title: string; body: string } | undefined;
  s.gh.mockImplementation((cmd, args, options) => {
    if (args!.includes('--paginate')) return [{ title: 'Other', body: '' }, { title: 'New task', body: '', html_url: 'https://github.com/maddevsio/project-24-7/issues/91' }, ...(created ? [created] : [])].map(issue => JSON.stringify(issue)).join('\n') + '\n';
    const result = transport(cmd, args, options);
    if (args!.includes('POST')) {
      created = { ...JSON.parse(String(result)), title: 'New task' };
      throw new Error('POST response lost');
    }
    return result;
  });
  expect(() => s.run()).toThrow('POST response lost');
  const digest = readBodyState(created!.body, created!.html_url)!.requests[0].digest;
  s.run();
  expect(s.gh.mock.calls.filter(call => call[1]!.includes('POST'))).toHaveLength(1);
  const patch = s.gh.mock.calls.find(call => call[1]!.includes('PATCH'))!;
  const finished = readBodyState(JSON.parse(String((patch[2] as { input: string }).input)).body, created!.html_url)!;
  expect(finished.issue).toBe(created!.html_url);
  expect(finished.requests[0]).toMatchObject({ digest, command: { issue: 90, exit: 0, finishedAt: expect.any(String) } });
  expect(JSON.parse(s.output[0]).issue).toBe(90);
});

it('returns the same issue when completion PATCH persisted but its response was lost', () => {
  const s = scenario();
  const transport = s.gh.getMockImplementation()!;
  let created: Record<string, unknown> | undefined;
  s.gh.mockImplementation((cmd, args, options) => {
    if (args!.includes('--paginate')) return created ? JSON.stringify(created) : '';
    const result = transport(cmd, args, options);
    if (args!.includes('POST')) created = { ...JSON.parse(String(result)), title: 'New task' };
    if (args!.includes('PATCH')) {
      created!.body = JSON.parse(String((options as { input: string }).input)).body;
      throw new Error('Completion response lost');
    }
    return result;
  });
  expect(() => s.run()).toThrow('Completion response lost');
  expect(readBodyState(String(created!.body), String(created!.html_url))!.requests[0].command).toMatchObject({ issue: 90, finishedAt: expect.any(String), exit: 0 });
  s.run();
  expect(JSON.parse(s.output[0]).issue).toBe(90);
  expect(s.gh.mock.calls.filter(call => call[1]!.includes('POST'))).toHaveLength(1);
  expect(s.gh.mock.calls.filter(call => call[1]!.includes('PATCH'))).toHaveLength(1);
});

it('uses configured task labels and input byte limits before creation', () => {
  const s = scenario();
  Object.assign(s.config.projects.sample.policy, { taskReadyLabel: 'custom-ready', taskWaitingLabel: 'custom-wait', taskBacklogLabel: 'custom-backlog' });
  files.writeFileSync(s.configPath, JSON.stringify(s.config));
  s.run(['--dry-run']);
  expect(JSON.parse(s.output.at(-1)!)).toMatchObject({ label: 'custom-ready' });
  s.run(['--dry-run', '--state', 'backlog']);
  expect(JSON.parse(s.output.at(-1)!)).toMatchObject({ label: 'custom-backlog' });
  s.gh.mockReturnValue(JSON.stringify({ number: 2, state: 'open' }));
  s.run(['--dry-run', '--depends', '#2']);
  expect(JSON.parse(s.output.at(-1)!)).toMatchObject({ label: 'custom-wait' });
  s.config.projects.sample.policy.taskInputBytes = Buffer.byteLength(source.trim()) - 1;
  files.writeFileSync(s.configPath, JSON.stringify(s.config)); s.gh.mockClear();
  expect(() => s.run(['--dry-run'])).toThrow('Task input exceeds');
  expect(s.gh).not.toHaveBeenCalled();
});

it('adds a validated Found in reference without changing dependency readiness', () => {
  const s = scenario();
  s.run(['--found-in', '#2', '--dry-run'], s.textArgs);
  expect(s.output[0]).toContain('| Found in | #2 |');
  expect(s.output[0]).toContain('labels: ready');
  expect(s.gh).toHaveBeenCalledTimes(1);
  expect(() => s.run(['--found-in', '#1,#2'])).toThrow('one finding');
});

it('validates configured priorities before observation and creates one selected label', () => {
  const s = scenario();
  s.config.projects.sample.priorities = ['urgent', 'medium'];
  s.config.projects.sample.policy.taskReadyLabel = 'Ready';
  files.writeFileSync(s.configPath, JSON.stringify(s.config));
  expect(() => s.run(['--priority', 'high'])).toThrow('PRIORITY must be one of: urgent, medium');
  expect(s.gh).not.toHaveBeenCalled();
  s.run(['--dry-run', '--priority', 'urgent'], s.textArgs);
  expect(s.output[0]).toContain('labels: priority:urgent');
  s.run(['--priority', 'medium']);
  const post = s.gh.mock.calls.find(call => call[1]!.includes('POST'))!;
  expect(JSON.parse(String((post[2] as { input: string }).input)).labels).toEqual(['Ready', 'priority:medium']);
});

it.each([undefined, 'auto', 'ready'])('refuses missing priority in state %s before any GitHub call', state => {
  const s = scenario();
  s.config.projects.sample.priorities = ['urgent', 'medium'];
  files.writeFileSync(s.configPath, JSON.stringify(s.config));
  for (const dryRun of [false, true]) {
    expect(() => s.own({ priority: undefined, ...(state ? { state } : {}), 'dry-run': dryRun })).toThrow(/^PRIORITY must be one of: urgent, medium$/);
  }
  expect(s.gh).not.toHaveBeenCalled();
  expect(s.output).toEqual([]);
});

it('creates backlog without a priority label and accepts explicit ready priority', () => {
  const s = scenario();
  s.own({ state: 'backlog', priority: undefined });
  const post = s.gh.mock.calls.find(call => call[1]!.includes('POST'))!;
  expect(JSON.parse(String((post[2] as { input: string }).input)).labels).toEqual(['backlog']);
  s.own({ state: 'ready', priority: 'medium', 'dry-run': true });
  expect(JSON.parse(s.output[1]).label).toBe('ready');
});
