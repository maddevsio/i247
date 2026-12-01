import { z } from 'zod';
import * as roleFixture from '../fixtures/role-capability-fixture.js';
import { quality, scenario, source } from '../fixtures/task-new-fixture.js';
import * as files from 'node:fs';
import { expect, it } from 'vitest';
import { readBodyState } from '../../src/publication/github-body.js';
import * as mutations from '../../src/task/github-update.js';
import * as markdown from '../../src/cli/markdown-source.js';
import { actors } from '../fixtures/fixture.js';
import { approveFixtureIssue, bodyTime, githubFixture } from '../fixtures/github-fixture.js';
import { githubBodySchema, githubIssueWriteSchema, githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';


const createdTask = z.looseObject({ url: z.url() });

it('renders the exact template, resolves all links once, creates a ready issue and emits JSON', () => {
  const s = scenario();
    s.own({ parent: '#1', depends: '#1,#2', blocks: '#3' });
    expect(s.gh.mock.calls.filter(call => call[1]!.includes('graphql')).length).toBeGreaterThan(0);
    expect(s.gh).toHaveBeenCalledWith('gh', ['api', '--paginate', '--jq', '.[] | select(.title == "New task") | {number, title, body, html_url}', 'repos/maddevsio/i247/issues?state=open&per_page=100', '--include'], expect.objectContaining({ encoding: 'utf8' }));
    const created = createdTask.parse(JSON.parse(s.output[0]));
    expect(created).toEqual({ issue: 90, url: 'https://github.com/maddevsio/i247/issues/90', label: 'ready', repository: 'maddevsio/i247', next: 'Read task-status for the created issue before assigning work.' });
    const post = s.gh.mock.calls.find(call => (call[1]!.includes('POST') && !call[1]!.includes('graphql')))!;
    const payload = readGithubInput(post[2], githubIssueWriteSchema);
    expect(payload.labels).toEqual(['waiting']);
    expect(s.native.issues.get(90)!.issueType!.name).toBe('Task');
    expect(s.native.issues.get(90)!.parent!.number).toBe(1);
    const body = payload.body;
    expect(markdown.requirementsText(body)).toBe(source.trim());
    const started = readBodyState(body, created.url)!;
    expect(started.requests[0].command).toMatchObject({ verb: 'task-new', issue: 0, sessionId: 'actual-thread', startedAt: new Date(bodyTime).toISOString(), finishedAt: null, exit: null });
    const patch = s.gh.mock.calls.find(call => call[1]!.includes('PATCH'))!;
    const completed = readBodyState(readGithubInput(patch[2], githubBodySchema).body, created.url)!;
    expect(completed.requests[0].command).toMatchObject({ issue: 90, exit: 0, finishedAt: new Date(bodyTime).toISOString() });
});


it('dry run never writes; dependencies alone determine waiting, no dependencies means ready', () => {
  const s = scenario();
    s.native.issues.get(2)!.state = 'OPEN';
    s.own({ 'dry-run': true, depends: '#2' });
    expect(JSON.parse(s.output[0])).toMatchObject({ dryRun: true, label: 'waiting', repository: 'maddevsio/i247', next: 'Inspect the body below; run without --dry-run to create the issue.' });
    s.own({ 'dry-run': true, blocks: '#2' });
    expect(JSON.parse(s.output[1]) as unknown).toHaveProperty('label', 'ready');
    s.own({ 'dry-run': true });
    expect(JSON.parse(s.output[2])).toMatchObject({ dryRun: true, label: 'ready', repository: 'maddevsio/i247', next: 'Inspect the body below; run without --dry-run to create the issue.' });
    expect(s.gh.mock.calls.every(call => call[1]!.includes('graphql'))).toBe(true);
    expect(s.gh.mock.calls.every(call => !readGithubInput(call[2], githubGraphqlInputSchema).query.startsWith('mutation'))).toBe(true);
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
    for (const option of ['config', 'role', 'session', 'title', 'input-file']) {
      expect(() => s.run([], s.args.filter((_, index) => index !== s.args.indexOf(`--${option}`) && index !== s.args.indexOf(`--${option}`) + 1))).toThrow('requires');
    }
    const change = (flag: string, value: string) => s.args.map((arg, index) => index === s.args.indexOf(flag) + 1 ? value : arg);
    for (const [args, error] of [
      [change('--role', 'reviewer'), 'Forbidden'], [change('--role', 'implementer'), 'Forbidden: task.create'],
      [change('--title', '   '), 'Title'],
      [change('--title', 'x'.repeat(257)), 'Title'], [change('--title', 'a\nb'), 'Title'],
    ] as [string[], string][]) expect(() => s.run([], args)).toThrow(error);
    for (const extra of [['extra'], ['--summary', 'state']]) expect(() => s.run(extra)).toThrow('requires');
    for (const [flag, value] of [['parent', '#1,#2'], ['depends', '#1,#1'], ['blocks', '1'], ['depends', '#9007199254740992']]) expect(() => s.run([`--${flag}`, value])).toThrow(/references|parents/);
    delete s.config.githubReadiness;
    files.writeFileSync(s.configPath, JSON.stringify(s.config));
    expect(() => s.run()).toThrow('repository');
    expect(s.gh).not.toHaveBeenCalled();
});


it('fails closed for unknown dependencies, PRs, invalid states and uncertain creation without retries', () => {
  const s = scenario();
    for (const response of ['not json', JSON.stringify({ number: 99, state: 'closed' }), JSON.stringify({ number: 1, state: 'closed', pull_request: {} }), JSON.stringify({ number: 1, state: 'unknown' })]) {
      s.gh.mockReturnValue(response);
      expect(() => s.run(['--depends', '#1'])).toThrow();
    }
    s.gh.mockImplementation(() => { throw new Error('network failure'); });
    expect(() => s.run(['--depends', '#1'])).toThrow('network failure');
    s.gh.mockClear();
    expect(() => s.run()).toThrow('network failure');
    expect(s.gh).toHaveBeenCalledTimes(1);
    expect(s.output).toEqual([]);
});


it('normalizes CRLF and leaves fenced examples outside structural validation', async () => {
  const s = scenario();
    files.writeFileSync(s.input, source.replace('- Validation.', '```\n## Example\n```\n- Validation.').replaceAll('\n', '\r\n'));
    await s.run(['--dry-run'], s.textArgs);
    expect(s.output[0].split('\n\n').slice(1).join('\n\n')).not.toContain('\r');
});


it('localizes Russian fields and headings, accepts English fallback, and falls back for unknown locales', async () => {
  const s = scenario();
    s.config.language = 'ru';
    s.config.githubReadiness!.taskSections = ['Проблема / цель', 'Входит в задачу', 'Не входит в задачу', 'Критерии готовности'];
    files.writeFileSync(s.configPath, JSON.stringify(s.config));
    await s.run(['--dry-run'], s.textArgs);
    const body: string = s.output[0].split('\n\n').slice(1).join('\n\n');
    expect(body).not.toContain('| Поле |');
    const sections = ['Проблема / цель', 'Входит в задачу', 'Не входит в задачу', 'Критерии готовности'];
    for (const heading of sections) expect(body).toContain(`## ${heading}`);
    expect(markdown.requirementsText(body)).toBe(body.trim());
    files.writeFileSync(s.input, body.slice(body.indexOf('## ')).replace(quality, '- [ ] **AC-02** — make check и CI check зелёные на head SHA; независимое ревью.'));
    await s.run(['--dry-run'], s.textArgs);
    expect(s.output[1].split('\n\n').slice(1).join('\n\n')).toContain('независимое ревью');
    s.config.language = 'fr';
    delete s.config.githubReadiness!.taskSections;
    files.writeFileSync(s.configPath, JSON.stringify(s.config));
    files.writeFileSync(s.input, source);
    await s.run(['--dry-run'], s.textArgs);
    expect(s.output[2].split('\n\n').slice(1).join('\n\n')).toContain('## Problem / goal');
});


it.each(['en', 'ru'])('assigns a generated %s task through the owning harness and retains requirements on retry', async language => {
  const s = scenario();
  s.config.language = language;
  files.writeFileSync(s.configPath, JSON.stringify(s.config));
  await s.run(['--dry-run'], s.textArgs);
  const body: string = s.output[0].split('\n\n').slice(1).join('\n\n');
  const fixture = githubFixture();
  fixture.issues.get(18)!.body = body;
  approveFixtureIssue(fixture.config, fixture.issues.get(18)!);
  const operation = { action: 'assign', projectId: 'example', issue: 18, expectedVersion: 0, requestId: 'new-task-assignment',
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

it('lets the supervisor file tasks with its own trusted identity', async () => {
  const s = scenario();
  await s.run([], s.args.map((arg, index) => index === s.args.indexOf('--role') + 1 ? 'supervisor' : arg));
  const post = s.gh.mock.calls.find(call => (call[1]!.includes('POST') && !call[1]!.includes('graphql')))!;
  const body = readGithubInput(post[2], githubBodySchema).body;
  expect(readBodyState(body, 'https://github.com/maddevsio/i247/issues/0')!.requests[0].command!.role).toBe('supervisor');
});

it('accepts inline prose through the same task creation path', () => {
  const s = scenario();
  s.own({ 'input-file': undefined, text: source, 'dry-run': true });
  expect(JSON.parse(s.output[0])).toMatchObject({ dryRun: true, label: 'ready' });
});

it.each([true, false])('uses explicit renamed creation authority (granted: %s)', granted => {
  const s = scenario();
  roleFixture.renameRoles(s.config);
  if (!granted) s.config.roles.steward.permissions = ['github.update'];
  files.writeFileSync(s.configPath, JSON.stringify(s.config));
  const create = () => s.own({ role: 'steward', 'dry-run': true });
  if (granted) {
    create();
    expect(JSON.parse(s.output[0]) as unknown).toHaveProperty('dryRun', true);
  } else {
    expect(create).toThrow('Forbidden: task.create');
    expect(s.gh.mock.calls).toHaveLength(0);
  }
});
