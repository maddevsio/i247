import { scenario, source } from './task-new-fixture.js';
import * as files from 'node:fs';
import { expect, it, vi } from 'vitest';
import { runCli } from '../src/cli.js';
import { readBodyState } from '../src/github-body.js';
import * as markdown from '../src/markdown-source.js';
import { githubFixture } from './github-fixture.js';
import { literalText } from './literal-text.js';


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
  for (const value of ['', 'true']) expect(() => s.run(['--state', value])).toThrow(/schema-valid input|STATE must be auto or backlog/);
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
    s.run(['--title', title], s.args.filter((_, i) => i !== at && i !== at + 1));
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
  runCli(['task-edit', '--config', s.configPath, '--project', 'example', '--role', 'coordinator', '--session', 'actual-thread', '--issue', '8', '--input-file', s.input, '--format', 'json'], text => output.push(text));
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
