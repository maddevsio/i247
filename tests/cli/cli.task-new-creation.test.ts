import { scenario, source } from '../fixtures/task-new-fixture.js';
import * as files from 'node:fs';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { runCli } from '../../src/cli/cli.js';
import { readBodyState } from '../../src/publication/github-body.js';
import * as markdown from '../../src/cli/markdown-source.js';
import { githubFixture } from '../fixtures/github-fixture.js';
import { literalText } from '../fixtures/literal-text.js';

const taskBodySchema = z.object({ body: z.string() });
const taskCreationSchema = taskBodySchema.extend({ title: z.string() });


it('defaults to compact text for creation and includes the complete body in dry-run text', async () => {
  const s = scenario();
  const args = s.args.filter((value, index) => value !== '--format' && s.args[index - 1] !== '--format');
  await s.run([], args);
  expect(s.output[0]).toContain('task-new created');
  expect(s.output[0]).toContain('https://github.com/maddevsio/i247/issues/90');
  expect(s.output[0]).toContain('label: ready');
  await s.run(['--dry-run'], args);
  expect(s.output[1]).toContain('task-new validated (dry run)');
  expect(s.output[1]).toContain(source.trim());
  expect(s.output[1]).toContain('labels: ready');
});


it('creates backlog regardless of dependency readiness and rejects state outside the enumeration before reads', async () => {
  const s = scenario();
  for (const value of ['', 'true']) expect(() => s.run(['--state', value])).toThrow(/schema-valid input|STATE must be auto or backlog/);
  expect(s.gh).not.toHaveBeenCalled();
  await s.run(['--state', 'backlog']);
  expect(JSON.parse(s.output[0]) as unknown).toHaveProperty(['label'], 'backlog');
  s.native.issues.get(2)!.state = 'OPEN';
  await s.run(['--dry-run', '--depends', '#2', '--state', 'backlog']);
  expect(JSON.parse(s.output[1]) as unknown).toHaveProperty(['label'], 'backlog');
  await s.run(['--dry-run', '--state', 'auto']);
  expect(JSON.parse(s.output[2]) as unknown).toHaveProperty(['label'], 'ready');
});


it('publishes literal title and body text from the environment and input file', async () => {
  const s = scenario();
  const title = literalText.replaceAll('\n', ' ');
  vi.stubEnv('TITLE', title);
  try {
    files.writeFileSync(s.input, source.replace('Create bounded tasks.', literalText));
    const at = s.args.indexOf('--title');
    await s.run(['--title', title], s.args.filter((_, i) => i !== at && i !== at + 1));
    const created = s.gh.mock.calls.find(([, args]) => (args!.includes('POST') && !args!.includes('graphql')))!;
    const payload = taskCreationSchema.parse(JSON.parse(String((created[2] as { input: string }).input)));
    expect(payload.title).toBe(title);
    expect(payload.body).toContain(literalText);
  } finally { vi.unstubAllEnvs(); }
});


it('retains the unfinished creation receipt on completion failure and never repeats POST', () => {
  const s = scenario();
  const transport = s.gh.getMockImplementation()!;
  let phase = 'uncertain'; let reads = 0; let patched = false;
  s.gh.mockImplementation((command, args, options) => {
    if (args!.includes('graphql') || command === 'git') return transport(command, args, options);
    if (args!.includes('PATCH')) patched = true;
    if (String(args![1]).endsWith('/issues/90') && !args!.includes('PATCH')) {
      reads++;
      if (phase === 'uncertain' && reads === 1) throw new Error('uncertain completion');
      if (phase === 'changed' && reads === 1 || phase === 'readback' && patched) return JSON.stringify({ body: 'changed', labels: [] });
    }
    return transport(command, args, options);
  });
  expect(() => s.run()).toThrow('uncertain completion');
  const creation = s.gh.mock.calls.find(call => call[1]!.includes('POST') && !call[1]!.includes('graphql'))!;
  const initial = taskBodySchema.parse(JSON.parse(String((creation[2] as { input: string }).input))).body;
  expect(readBodyState(initial, 'https://github.com/maddevsio/i247/issues/90')!.requests[0].command!.finishedAt).toBeNull();
  phase = 'changed'; reads = 0;
  expect(() => s.run()).toThrow('changed before receipt completion');
  phase = 'readback'; reads = 0;
  expect(() => s.run()).toThrow('receipt readback mismatch');
});


it('ignores blank lines and refuses malformed JSON lines before creation', async () => {
  const s = scenario();
  const transport = s.gh.getMockImplementation()!;
  let inventory = '\n  \n';
  s.gh.mockImplementation((command, args, options) => args!.includes('--paginate') ? inventory : transport(command, args, options));
  await s.run();
  expect(JSON.parse(s.output[0]) as unknown).toHaveProperty(['issue'], 90);
  inventory = JSON.stringify({ title: 'Other', body: '' }) + '\nnot json\n';
  expect(() => s.run()).toThrow(SyntaxError);
});


it('accepts the rendered native task body and refuses a legacy header before GitHub access', async () => {
  const s = scenario();
  await s.run(['--dry-run'], s.textArgs);
  const body = s.output[0].split('\n\n').slice(1).join('\n\n');
  files.writeFileSync(s.input, body);
  await s.run(['--dry-run'], s.textArgs);
  expect(s.output[1].split('\n\n').slice(1).join('\n\n')).toBe(body);
  s.gh.mockClear();
  files.writeFileSync(s.input, '| Parent | #1 |\n\n' + body);
  expect(() => s.run(['--dry-run'])).toThrow('no header or preamble');
  expect(s.gh).not.toHaveBeenCalled();
});


it.each([false, true])('edits a task-new creation before its first assignment with header=%s', async header => {
  const s = scenario();
  await s.run();
  const patch = s.gh.mock.calls.find(call => call[1]!.includes('PATCH'))!;
  const created = taskBodySchema.parse(JSON.parse(String((patch[2] as { input: string }).input))).body;
  const fixture = githubFixture();
  fixture.issues.get(8)!.body = created.replaceAll('/issues/90', '/issues/8');
  files.writeFileSync(s.configPath, JSON.stringify(fixture.config));
  files.writeFileSync(s.input, header ? markdown.requirementsText(created) : source);
  const output: string[] = [];
  await runCli(['task-edit', '--state', 'auto', '--config', s.configPath, '--role', 'coordinator', '--session', 'actual-thread', '--issue', '8', '--input-file', s.input, '--format', 'json'], text => output.push(text));
  expect(fixture.state().assignment).toBeNull();
  expect(fixture.state().requests.at(-1)!.command).toMatchObject({ verb: 'task-edit', exit: 0 });
  expect(markdown.requirementsText(taskBodySchema.parse(JSON.parse(output[0])).body)).toBe(markdown.requirementsText(created));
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
