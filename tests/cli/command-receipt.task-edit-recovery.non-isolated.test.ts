import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import * as edits from '../fixtures/task-edit-fixture.js';
import * as files from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { expect, it, onTestFinished, vi } from 'vitest';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { literalText } from '../fixtures/literal-text.js';
import { githubBodySchema } from '../fixtures/input/github-request.js';


it('refuses a concurrent label change at requirements readback', () => {
  const s = edits.editing();
  edits.changeAtWrite(s, 1, () => { s.f.issues.get(8)!.labels = []; });
  expect(() => s.run()).toThrow('Task edit readback mismatch');
});


it('promotes a newly created backlog issue without managed assignment metadata using state-only supervisor edit', async () => {
  const s = edits.editing();
  edits.clearIssueFacts(s);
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
    expect(started.command!.recovery).toBe('Repeat task-edit with the original requirements and field selectors');
    process.chdir(beta.path);
    await s.run([], s.args);
    const completed = s.f.state().requests.at(-1)!;
    expect(completed.id).toBe(started.id);
    expect(completed.command!.startedAt).toBe(started.command!.startedAt);
    expect(completed.command).toMatchObject({ exit: 0, finishedAt: asymmetric.any(String) });
    expect(s.f.state().requests).toHaveLength(1);
    expect(s.f.issues.get(8)!.body).toContain('New requirements.');
    expect(s.f.calls.some(call => call.endpoint.startsWith('repos/example/beta/'))).toBe(false);
  } finally { process.chdir(original); beta.remove(); }
});


it('recovers an uncertain edit readback through a single retained receipt', async () => {
  const s = edits.editing();
  const writes = edits.changeAtWrite(s, 1, () => { s.f.issues.get(8)!.body += '\nConcurrent update'; });
  expect(() => s.run()).toThrow('Task edit readback mismatch');
  expect(writes()).toBe(1);
  const attempt = s.f.state().requests.at(-1)!;
  expect(attempt.command?.finishedAt).toBeNull();
  s.f.afterWrite();
  await s.run();
  expect(s.f.state().requests).toMatchObject([{ id: attempt.id, command: { exit: 0 } }]);
});


it('refuses a concurrent installation state change after persisting command start', () => {
  const s = edits.editing();
  const description = s.f.issues.get(8)!.body;
  let changed = false;
  s.f.hook((endpoint, patch) => {
    if (changed || patch || !endpoint.endsWith('/issues/8')) return;
    const state = s.f.state();
    if (state.requests.at(-1)?.command?.finishedAt !== null) return;
    changed = true;
    state.version++;
    s.f.setState(state);
  });
  expect(() => s.run()).toThrow('Issue facts changed before edit completion');
  expect(s.f.issues.get(8)!.body).toBe(description);
  expect(s.f.state().requests.at(-1)?.command?.finishedAt).toBeNull();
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


it('refuses a changed edit while the original receipt is unconfirmed', async () => {
  const s = edits.editing();
  const started = edits.interruptRequirementsPatch(s, () => {});
  files.writeFileSync(s.input, edits.template.replace('New requirements.', 'Another request.'));
  expect(() => s.run()).toThrow('repeat the original edit before changing the request');
  expect(s.f.state().requests).toEqual([started]);
  files.writeFileSync(s.input, edits.template);
  await s.run();
  expect(s.f.state().requests.at(-1)).toMatchObject({ id: started.id, command: { exit: 0 } });
});

it('refuses requirements exceeding the configured text limit before persisting the receipt', () => {
  const s = edits.editing();
  const original = s.f.issues.get(8)!.body;
  files.writeFileSync(s.input, edits.template.replace('New requirements.', 'x'.repeat(65000)));
  expect(() => s.run()).toThrow('Task input exceeds 60000 bytes');
  expect(s.f.calls.filter(call => call.patch)).toHaveLength(0);
  expect(s.f.issues.get(8)!.body).toBe(original);
  expect(s.f.state().requests).toEqual([]);
  expect(s.output).toEqual([]);
});

it('edits an issue with long UTF-8 requirements using a single description PATCH', async () => {
  const s = edits.editing();
  const text = 'я'.repeat(14500);
  files.writeFileSync(s.input, edits.template.replace('New requirements.', text));
  const writes = edits.changeAtWrite(s, 0, () => {});
  await s.run();
  expect(writes()).toBe(1);
  expect(s.f.issues.get(8)!.body).toContain(text);
  const receipt = s.f.state().requests.at(-1)!;
  expect(receipt.command).toMatchObject({ finishedAt: asymmetric.any(String), exit: 0 });
  expect(JSON.stringify(receipt)).not.toContain(text);
});
