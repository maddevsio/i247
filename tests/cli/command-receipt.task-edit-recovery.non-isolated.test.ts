import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import * as edits from '../fixtures/task-edit-fixture.js';
import * as files from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { shellCommands } from '../../src/documentation/shell.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { expect, it, onTestFinished, vi } from 'vitest';
import * as commandLifecycle from '../../src/cli/command-receipt.js';
import * as bodyState from '../../src/publication/github-body.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { literalText } from '../fixtures/literal-text.js';
import { githubBodySchema } from '../fixtures/input/github-request.js';


it.each([1, 2])('refuses concurrent label changes at write %s', failAt => {
  const s = edits.editing();
  edits.changeAtWrite(s, failAt, () => { s.f.issues.get(8)!.labels = []; });
  expect(() => s.run()).toThrow(failAt === 1 ? 'changed before edit completion' : 'readback mismatch');
});


it('promotes a newly created backlog issue without managed assignment metadata using state-only supervisor edit', async () => {
  const s = edits.editing();
  s.f.issues.get(8)!.body = edits.execution + '\n\n' + edits.template;
  s.f.issues.get(8)!.labels = [{ name: 'backlog' }];
  const args = s.args.map((a, i) => i === s.args.indexOf('--role') + 1 ? 'supervisor' : a)
    .filter((_, i) => i !== s.args.indexOf('--input-file') && i !== s.args.indexOf('--input-file') + 1);
  await s.run(['--state', 'auto', '--dry-run', '--format', 'json'], args);
  expect(JSON.parse(s.output.at(-1)!) as unknown).toHaveProperty(['next'], 'Coordinator may assign task #8');
  expect(s.f.calls.some(c => c.patch)).toBe(false);
  await s.run(['--state', 'auto'], args);
  expect(s.f.state().requirements.snapshot).toBe(edits.template.trim());
  expect(s.f.state().requests.at(-1)!.command).toMatchObject({ verb: 'task-edit', exit: 0 });
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'ready' }]);
});


it('publishes literal text from the input file without interpreting its contents', async () => {
  const s = edits.editing();
  files.writeFileSync(s.input, edits.template.replace('New requirements.', literalText));
  await s.run();
  expect(s.f.issues.get(8)!.body).toContain(literalText);
});


it('replays an interrupted edit from a different installation directory using its original config and input', async () => {
  const s = edits.editing();
  const beta = temporaryDirectory('task-edit-beta-');
  const original = process.cwd();
  const relativeArgs = s.args.map(arg => arg === s.path || arg === s.input ? basename(arg) : arg);
  files.writeFileSync(join(beta.path, basename(s.path)), JSON.stringify({ ...s.f.config, id: 'beta', githubReadiness: { ...s.f.config.githubReadiness, repository: 'example/beta' } }));
  files.writeFileSync(join(beta.path, basename(s.input)), edits.template.replace('New requirements.', 'Beta requirements.'));
  try {
    process.chdir(dirname(s.path));
    const started = edits.interruptRequirementsPatch({ ...s, run: () => s.run([], relativeArgs) }, () => {
      expect(s.f.state().requests.at(-1)!.command).toMatchObject({ verb: 'task-edit', finishedAt: null, exit: null });
      expect(s.f.issues.get(8)!.body).not.toContain('New requirements.');
    });
    const [command] = shellCommands(started.command!.recovery!);
    process.chdir(beta.path);
    await s.run([], command.slice(1));
    const completed = s.f.state().requests.at(-1)!;
    expect(completed.id).toBe(started.id);
    expect(completed.command!.startedAt).toBe(started.command!.startedAt);
    expect(completed.command).toMatchObject({ exit: 0, finishedAt: asymmetric.any(String) });
    expect(s.f.state().requests).toHaveLength(1);
    expect(s.f.issues.get(8)!.body).toContain('New requirements.');
    expect(s.f.calls.some(call => call.endpoint.startsWith('repos/example/beta/'))).toBe(false);
  } finally { process.chdir(original); beta.remove(); }
});


it.each([2, 3])('keeps uncertain edit/completion readback recoverable at write %s', async failAt => {
  const s = edits.editing();
  const writes = edits.changeAtWrite(s, failAt, () => { s.f.issues.get(8)!.body += '\nConcurrent update'; });
  expect(() => s.run()).toThrow(failAt === 2 ? 'Task edit readback mismatch' : 'completion readback mismatch');
  expect(writes()).toBe(failAt);
  s.f.afterWrite();
  await s.run();
  expect(s.f.state().requests).toHaveLength(failAt === 2 ? 1 : 2);
  expect(s.f.state().requests.at(-1)!.command!.exit).toBe(0);
});


it('refuses a concurrent metadata change after persisting command start', () => {
  const s = edits.editing();
  let reads = 0;
  s.f.hook((endpoint, patch) => {
    if (!(endpoint.endsWith('/issues/8') && !patch && ++reads === 4)) {
      return;
    }

    const state = s.f.state();
    state.version++;
    s.f.setState(state);
  });
  expect(() => s.run()).toThrow('changed before edit completion');
});


it('starts a new A to B to A transition and resumes an interrupted restoring PATCH', async () => {
  const s = edits.editing();
  vi.useFakeTimers();
  onTestFinished(() => { vi.useRealTimers(); });
  vi.setSystemTime('2026-11-11T14:01:00Z');
  await s.run();
  const first = s.f.state().requests.at(-1)!;
  files.writeFileSync(s.input, edits.template.replace('New requirements.', 'Requirements B.'));
  vi.setSystemTime('2026-11-11T14:02:00Z');
  await s.run();
  const earlier = s.f.state().requests;
  files.writeFileSync(s.input, edits.template);
  vi.setSystemTime('2026-11-11T14:03:00Z');
  const restoring = edits.interruptRequirementsPatch(s, () => {
    const status = projectTaskStatus(s.f.config.githubReadiness!, 8);
    expect(status.commands.at(-1)).toMatchObject({ summary: 'in flight: coordinator task-edit since 14:03', finishedAt: null, exit: null });
    expect(s.f.issues.get(8)!.body).toContain('Requirements B.');
  });
  expect(restoring.id).not.toBe(first.id);
  expect(s.f.state().requests.slice(0, 2)).toEqual(earlier);
  vi.setSystemTime('2026-11-11T14:04:00Z');
  await s.run(['--format', 'json']);
  const completed = s.f.state().requests.at(-1)!;
  expect(completed.id).toBe(restoring.id);
  expect(completed.command).toMatchObject({ startedAt: '2026-11-11T14:03:00.000Z', finishedAt: '2026-11-11T14:04:00.000Z', exit: 0 });
  expect(s.f.state().requests).toHaveLength(3);
  expect(githubBodySchema.parse(JSON.parse(s.output.at(-1)!)).body).toContain('New requirements.');
});


it('resumes an unfinished task-edit receipt saved before transition identities were introduced', async () => {
  const s = edits.editing();
  const state = s.f.state();
  const legacy = commandLifecycle.commandReceipt({ role: 'coordinator', sessionId: 'root' },
    { verb: 'task-edit', issue: 8, pr: null, head: null, alias: 'coordinator', recovery: 'Repeat original edit' },
    { requirements: edits.template }, '2026-11-11T14:00:00.000Z');
  state.requests.push(legacy);
  s.f.setState(state);
  await s.run();
  expect(s.f.state().requests).toHaveLength(1);
  expect(s.f.state().requests[0]).toMatchObject({ id: legacy.id, command: { startedAt: '2026-11-11T14:00:00.000Z', finishedAt: asymmetric.any(String), exit: 0 } });
});


it('refuses oversized requested input before any receipt or requirements PATCH', () => {
  const s = edits.editing();
  const original = s.f.issues.get(8)!.body;
  files.writeFileSync(s.input, edits.template.replace('New requirements.', 'x'.repeat(65000)));
  expect(() => s.run()).toThrow('Task input exceeds 60000 bytes');
  expect(s.f.calls.filter(call => call.patch)).toHaveLength(0);
  expect(s.f.issues.get(8)!.body).toBe(original);
  expect(s.f.state().requests).toEqual([]);
  expect(s.output).toEqual([]);
});


it('prunes for the requested edit before saving the start receipt', async () => {
  const s = edits.editing();
  const state = s.f.state();
  state.requests = Array.from({ length: 20 }, (_, index) => ({ id: `old-${index}`, digest: 'a'.repeat(64), publication: null, operation: JSON.stringify({ historical: 'x'.repeat(1800) }) }));
  s.f.setState(state);
  files.writeFileSync(s.input, edits.template.replace('New requirements.', 'x'.repeat(26000)));
  const saved: string[] = [];
  s.f.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8')) saved.push(s.f.issues.get(8)!.body);
  });
  await s.run();
  expect(saved).toHaveLength(3);
  for (const body of saved) expect(Buffer.byteLength(body)).toBeLessThanOrEqual(60000);
  const started = bodyState.readBodyState(saved[0], state.issue)!;
  expect(started.requests.length).toBeLessThan(21);
  expect(started.requests.at(-1)!.command).toMatchObject({ finishedAt: null, exit: null });
  expect(s.f.state().requests.at(-1)!.command).toMatchObject({ finishedAt: asymmetric.any(String), exit: 0 });
});

it('refuses an edit that would consume review headroom once the UTF-8 requirements are reconciled', () => {
  const s = edits.editing();
  const original = s.f.issues.get(8)!.body;
  files.writeFileSync(s.input, edits.template.replace('New requirements.', 'я'.repeat(14500)));
  expect(() => s.run()).toThrow(/Reconciled task body needs \d+ bytes, above the 60000-byte publication budget/);
  expect(s.f.issues.get(8)!.body).toBe(original);
  expect(s.f.calls.filter(call => call.patch)).toHaveLength(0);
});
