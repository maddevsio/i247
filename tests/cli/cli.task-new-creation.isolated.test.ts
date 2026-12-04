import { scenario, source } from '../fixtures/task-new-fixture.js';
import * as files from 'node:fs';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { runCli } from '../../src/cli/cli.js';
import { coreStore } from '../../src/config/state/core-store.js';
import * as markdown from '../../src/cli/markdown-source.js';
import { literalText } from '../fixtures/literal-text.js';
import { githubBodySchema, readGithubInput } from '../fixtures/input/github-request.js';

const taskCreationSchema = githubBodySchema.extend({ title: z.string() });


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
    const [created] = s.issuePosts();
    const payload = readGithubInput(created[2], taskCreationSchema);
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
  expect(Object.values(coreStore(s.config).read()!.issueCreations!)).toEqual([{ issue: 90 }]);
  expect(s.facts()).toBeNull();
  phase = 'changed'; reads = 0;
  expect(() => s.run()).toThrow('changed before creation receipt completion');
  phase = 'readback'; reads = 0;
  expect(() => s.run()).toThrow('receipt readback mismatch');
});


it('never scans Issue inventory to identify a created task', async () => {
  const s = scenario();
  const transport = s.gh.getMockImplementation()!;
  s.gh.mockImplementation((command, args, options) => args!.includes('--paginate') ? 'not json' : transport(command, args, options));
  await s.run();
  await s.run();
  expect(s.issuePosts()).toHaveLength(1);
  expect(s.output.map(value => JSON.parse(value) as unknown)).toMatchObject([{ issue: 90 }, { issue: 90 }]);
  expect(s.gh.mock.calls.some(call => call[1]?.includes('--paginate'))).toBe(false);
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


it.each(['inline', 'file'])('edits the original Issue before its first assignment using %s prose', async mode => {
  const s = scenario();
  await s.run();
  const created = s.description();
  const output: string[] = [];
  const changed = source.replace('Create bounded tasks.', 'Create a bounded result.');
  files.writeFileSync(s.input, changed);
  const input = mode === 'inline' ? ['--text', changed] : ['--input-file', s.input];
  await runCli(['task-edit', '--state', 'auto', '--config', s.configPath, '--role', 'coordinator',
    '--session', 'actual-thread', '--issue', '90', ...input, '--format', 'json'], text => output.push(text));
  expect(s.facts()!.assignment).toBeNull();
  expect(s.facts()!.requests.at(-1)!.command).toMatchObject({ verb: 'task-edit', exit: 0 });
  expect(markdown.requirementsText(githubBodySchema.parse(JSON.parse(output[0])).body)).toBe(changed.trim());
  expect(markdown.requirementsText(created)).toBe(source.trim());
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
