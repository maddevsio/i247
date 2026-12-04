import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { args, assign, data, fixtureFile, run, verbState } from '../fixtures/task-verb-fixture.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { expect, it, vi } from 'vitest';
import * as ownerCli from '../../src/cli/cli.js';
import * as ownerTaskCheckout from '../../src/task/task-checkout.js';
import * as ownerTaskVerbs from '../../src/task/task-verbs.js';
import * as ownerVerbRefusal from '../../src/model/verb-refusal.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { loadConfig } from '../../src/config/config-file.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { resumeOwnerStop } from '../../src/state/state-resume.js';
import { acEvidence } from '../../src/pr/pr-body-input.js';



it('dispatches meaning-only CLI verbs with one next line and machine JSON', async () => {
  const output: string[] = [];
  await ownerCli.runCli([...args, '--checkout', '/worker/worktree', 'task-start'], value => output.push(value));
  expect(ownerTaskCheckout.bindTaskCheckout).toHaveBeenLastCalledWith('maddevsio/i247', 8, verbState.f.state().assignment!.id, data.actors.implementer, '/worker/worktree', undefined);
  expect(output[0]).toMatch(/^next: [^\n]+\n$/);
  await ownerCli.runCli([...args, '--format', 'json', 'task-start'], value => output.push(value));
  expect(JSON.parse(output[1])).toMatchObject({ command: 'task-start', requestId: asymmetric.stringContaining('verb-') });
});



it('prints the derived assignment title through the trusted coordinator CLI and reuses it on retry', async () => {
  const coordinator = [...args]; coordinator[coordinator.indexOf('--role') + 1] = data.actors.coordinator.role; coordinator[coordinator.indexOf('--session') + 1] = data.actors.coordinator.sessionId;
  const command = [...coordinator, '--target-role', 'reviewer', '--target-session', 'independent-cli-thread', 'task-assign'];
  const output: string[] = [];
  const write = (value: string) => output.push(value);
  await ownerCli.runCli(command, write);
  await ownerCli.runCli(command, write);
  await ownerCli.runCli([...command, '--format', 'json'], write);
  expect(output.slice(0, 2)).toEqual(['next: Title the assigned thread: reviewer-8\n', 'next: already assigned; Title the assigned thread: reviewer-8\n']);
  const recorded = verbState.f.state().decisionAssignments;
  expect(recorded).toHaveLength(1);
  expect(recorded[0]).toMatchObject({ owner: 'reviewer-8', role: 'reviewer', sessionId: 'independent-cli-thread', workCycle: 1 });
  expect(JSON.parse(output[2])).toMatchObject({ command: 'task-assign', alias: 'reviewer-8', requestId: recorded[0].id });
  expect(output[0]).not.toContain('independent-cli-thread');
});



it('reads notes and maps meaning arguments, rejecting malformed selectors and extra identity fields', async () => {
  const directory = temporaryDirectory('verb-notes-');
  const notes = path.join(directory.path, 'notes.txt'); fs.writeFileSync(notes, 'Independent findings');
  const reviewer = [...args]; reviewer[reviewer.indexOf('--role') + 1] = 'reviewer'; reviewer[reviewer.indexOf('--session') + 1] = 'reviewer';
  expect(() => ownerCli.runCli([...reviewer, '--pr', '17', '--verdict', 'approve', '--notes', notes, 'review'], () => {})).toThrow('owned');
  await ownerCli.runCli([...args, '--checkout', '/worker/result', '--pr', '17', '--summary', 'Result', 'task-impl'], value => expect(value).toMatch(/^next:/));
  expect(ownerTaskCheckout.bindTaskCheckout).toHaveBeenLastCalledWith('maddevsio/i247', 8, verbState.f.state().assignment!.id, data.actors.implementer, '/worker/result', undefined);
  for (const extra of [[], ['--notes', 'forbidden'], ['--summary', 'irrelevant']]) {
    const selected = extra.length ? args : args.slice(0, -2);
    expect(() => ownerCli.runCli([...selected, ...extra, 'task-start'], () => {})).toThrow('schema-valid');
  }
  expect(() => ownerCli.runCli([...args, 'task-start', 'extra'], () => {})).toThrow('Verb requires');
  for (const value of ['0', '-1', '1.5', 'abc']) expect(() => ownerCli.runCli([...args.slice(0, -2), `--issue=${value}`, 'task-start'], () => {})).toThrow('positive integer');
  expect(() => ownerCli.runCli([...args, '--format', 'xml', 'task-start'], () => {})).toThrow('format');
  expect(() => ownerCli.runCli([...args, '--target-role', 'reviewer', '--target-session', 'reviewer', 'task-assign'], () => {})).toThrow(ownerVerbRefusal.VerbRefusal);
  expect(() => ownerCli.runCli([...args, '--target-role', 'reviewer', 'task-release'], () => {})).toThrow(ownerVerbRefusal.VerbRefusal);
  expect(() => ownerCli.runCli([...args, '--pr', '17', 'deliver'], () => {})).toThrow(ownerVerbRefusal.VerbRefusal);
  directory.remove();
});



it('enforces coordinator identity and exposes task-ready CLI JSON and text', async () => {
  verbState.f.issues.get(8)!.body = data.header('—');
  const input = { command: 'task-ready', projectId: 'example', issue: 8 };
  expect(() => ownerTaskVerbs.runTaskVerb(data.configuration(), data.actors.implementer, input)).toThrow(ownerVerbRefusal.VerbRefusal);
  expect(ownerTaskVerbs.runTaskVerb(data.configuration(), data.actors.coordinator, input)).toMatchObject({ command: 'task-ready', result: { issue: 8 } });
  for (const format of ['json', 'text']) {
    const write = vi.fn<(text: string) => void>();
    await ownerCli.runCli(['task-ready', '--config', fixtureFile.path, '--role', 'coordinator', '--session', 'coordinator', '--issue', '8', '--format', format], write);
    expect(write.mock.calls[0][0]).toContain(format === 'json' ? '"changed":false' : 'Ready: #8');
  }
});
it.each([false, true])('streams decision progress immediately with quiet=%s and preserves the result', async quiet => {
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.spyOn(ownerTaskVerbs, 'runTaskVerb').mockImplementation((_config, _actor, _input, progress) => {
    progress!('review: recording decision\n');
    return { alias: 'reviewer-8', next: 'Wait for acceptance' } as ReturnType<typeof ownerTaskVerbs.runTaskVerb>;
  });
  const write = vi.fn<(text: string) => void>();
  await ownerCli.runCli([...args, ...(quiet ? ['--quiet'] : []), 'task-start'], write);
  expect(write).toHaveBeenCalledWith('next: reviewer-8: Wait for acceptance\n');
  if (quiet) expect(stderr).not.toHaveBeenCalled();
  else expect(stderr).toHaveBeenCalledWith('review: recording decision\n');
});


it('passes inline decision notes to the owning review validator', () => {
  const reviewer = [...args]; reviewer[reviewer.indexOf('--role') + 1] = 'reviewer'; reviewer[reviewer.indexOf('--session') + 1] = 'reviewer';
  expect(() => ownerCli.runCli([...reviewer, '--pr', '17', '--verdict', 'approve', '--text', 'Independent inline notes', 'review'], () => {})).toThrow('owned');
});

it.each(['body', 'startup'] as const)('preserves Markdown result text and quiet mode (%s)', async mode => {
  const directory = temporaryDirectory('quiet-markdown-result-');
  const inputFile = path.join(directory.path, 'request.md');
  const body = '## Evidence\n"quotes", `code` and exact trailing spaces  \n';
  fs.writeFileSync(inputFile, `---\nissue: "8"\npr: "17"\n${mode === 'body' ? 'quiet: true\n' : ''}---\n${body}`);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.spyOn(ownerTaskVerbs, 'runTaskVerb').mockImplementation((_config, actor, input, progress) => {
    expect(actor).toEqual(data.actors.implementer);
    expect(input).toEqual({ command: 'task-impl', projectId: 'example', issue: 8, pr: 17, summary: body });
    progress!('recording result\n');
    return { alias: 'worker', next: 'Wait for review' } as ReturnType<typeof ownerTaskVerbs.runTaskVerb>;
  });
  const output = vi.fn<(text: string) => void>();
  try {
    await ownerCli.runCli(['task-impl', '--config', fixtureFile.path, '--role', data.actors.implementer.role, '--session', data.actors.implementer.sessionId,
      '--input', inputFile, '--format', 'json', ...(mode === 'startup' ? ['--quiet'] : [])], output);
    expect(JSON.parse(output.mock.calls[0][0])).toEqual({ alias: 'worker', next: 'Wait for review' });
    expect(stderr).not.toHaveBeenCalled();
  } finally { directory.remove(); }
});

it('passes implementation notes and AC JSON through the shared verb input', async () => {
  const evidence = [{ id: 'AC-01', status: 'verified', evidence: ['https://github.com/org/repo/actions/runs/1'], remaining: '' }];
  vi.spyOn(ownerTaskVerbs, 'runTaskVerb').mockImplementation((_config, _actor, input) => {
    expect(input).toMatchObject({ command: 'task-impl', notes: 'A limit', acEvidence: evidence });
    return { alias: 'worker', next: 'Review' } as ReturnType<typeof ownerTaskVerbs.runTaskVerb>;
  });
  await ownerCli.runCli([...args, 'task-impl', '--pr', '17', '--summary', 'Done', '--notes', 'A limit', '--ac-evidence', JSON.stringify(evidence)], () => {});
  expect(() => ownerCli.runCli([...args, 'task-impl', '--pr', '17', '--summary', 'Done', '--ac-evidence', 'invalid'], () => {}))
    .toThrow('ac-evidence requires a JSON array; see i247 task-impl --help');
});

it('documents the encoded AC evidence argument and its decoded rows in task-impl help and schema', async () => {
  const output: string[] = [];
  const write = (text: string) => output.push(text);
  await ownerCli.runCli(['task-impl', '--help'], write);
  await ownerCli.runCli(['task-impl', '--schema'], write);
  const [help, schema] = output;
  const { input } = JSON.parse(schema) as {
    input: { required: string[]; properties: Record<string, { description: string; examples: string[] }> };
  };
  const option = input.properties['ac-evidence'];
  expect(help).toContain(`--ac-evidence JSON  ${option.description}`);
  expect(help).toContain('https://github.com/ URLs');
  expect(help).toContain('verified rows require at least one');
  expect(help).toContain(`Example: --ac-evidence '${option.examples[0]}'`);
  expect(acEvidence.parse(JSON.parse(option.examples[0]))).toHaveLength(1);
  expect(input.required).not.toContain('ac-evidence');
  expect(option).toMatchObject({
    type: 'string', contentMediaType: 'application/json',
    contentSchema: {
      type: 'array', maxItems: 30,
      items: {
        required: ['id', 'status', 'evidence', 'remaining'],
        properties: {
          id: { pattern: '^AC-\\d+$' }, status: { enum: ['verified', 'in-progress', 'failed'] },
          evidence: { type: 'array', maxItems: 10 }, remaining: { maxLength: 200 },
        },
      },
    },
  });
});

it('refuses the retired selector before dispatching delivery CI', () => {
  expect(() => ownerCli.runCli([...args, '--project', 'other', '--pr', '17', 'deliver'], () => {})).toThrow("Unknown option '--project'");
});

it('shows the configured sender tag in decision JSON and text output', async () => {
  run('task-impl', { pr: 17, summary: 'Done' });
  assign();
  fs.writeFileSync(fixtureFile.path, JSON.stringify(verbState.f.config));
  const reviewer = [...args]; reviewer[reviewer.indexOf('--role') + 1] = 'reviewer'; reviewer[reviewer.indexOf('--session') + 1] = data.actors.reviewer.sessionId;
  const command = [...reviewer, 'review', '--pr', '17', '--verdict', 'approve', '--text', 'Checked assigned scope'];
  let output = '';
  await ownerCli.runCli(command, value => { output = value; });
  expect(output).toContain('next: reviewer-8:');
  await ownerCli.runCli([...command, '--format', 'json'], value => { output = value; });
  expect(JSON.parse(output)).toMatchObject({ alias: 'reviewer-8' });
});

it('preserves successful task-start output when the local registry becomes unavailable after publication', async () => {
  const config = loadConfig(fixtureFile.path), store = coreStore(config);
  store.initialize(); resumeOwnerStop(config, `owner-resume:${config.id}`, 'Explicit fixture OWNER instruction');
  const core = path.join(store.directory, 'state.json'), before = fs.readFileSync(core, 'utf8');
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true), output: string[] = [];
  vi.spyOn(ownerTaskVerbs, 'runTaskVerb').mockImplementation(() => {
    fs.writeFileSync(core, '{corrupted after external readback');
    return { alias: 'worker', requestId: 'verified-publication', next: 'Wait for independent review' } as ReturnType<typeof ownerTaskVerbs.runTaskVerb>;
  });
  try {
    await ownerCli.runCli([...args, 'task-start'], text => output.push(text));
    expect(output).toEqual(['next: worker: Wait for independent review\n']);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('assignment publication succeeded'));
    expect(fs.readFileSync(core, 'utf8')).toBe('{corrupted after external readback');
  } finally { fs.writeFileSync(core, before); }
});
