import * as fs from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { z } from 'zod';
import { stateInstallation, stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { cleanState, resetState } from '../../src/state/state-maintenance.js';

vi.mock('node:fs', async original => {
  const actual = await original<typeof fs>();
  return { ...actual, copyFileSync: vi.fn(actual.copyFileSync), rmSync: vi.fn(actual.rmSync), mkdirSync: vi.fn(actual.mkdirSync) };
});

function records() {
  const s = stoppedInstallation(), schema = z.strictObject({ resolved: z.boolean() });
  const area = { name: 'owned', validate: (value: unknown) => schema.safeParse(value).success, disposable: () => false };
  fs.mkdirSync(join(s.store.directory, 'owned'), { mode: 0o700 });
  for (const file of ['a.json', 'b.json']) fs.writeFileSync(join(s.store.directory, 'owned', file), '{"resolved":false}', { mode: 0o600 });
  return { ...s, area, snapshot: `${s.store.directory}.snapshot`, reset: (selection = 'all') => resetState(s.config, selection, `destroy:${s.config.id}:${selection}`, [area]) };
}

function interruptOnce(target: string, message: string) {
  let interrupted = false;
  return (path: fs.PathLike) => {
    if (String(path) !== target || interrupted) return;
    interrupted = true;
    throw new Error(message);
  };
}

it('resumes an interrupted snapshot copy only for the same selection and preserves both differing originals', () => {
  const s = records(), original = vi.mocked(fs.copyFileSync).getMockImplementation()!;
  const interrupt = interruptOnce(join(s.snapshot, 'owned', 'b.json'), 'copy interrupted');
  vi.mocked(fs.copyFileSync).mockImplementation((source, target, flags) => {
    interrupt(target);
    return original(source, target, flags);
  });
  onTestFinished(() => { vi.mocked(fs.copyFileSync).mockImplementation(original); });
  expect(s.reset).toThrow('copy interrupted');
  expect(s.store.read()?.maintenance?.phase).toBe('snapshot');
  expect(() => s.store.update(() => {})).toThrow('maintenance pending');
  expect(() => s.reset('bindings')).toThrow('Another reset selection');
  fs.writeFileSync(join(s.store.directory, 'owned', 'a.json'), '{"resolved":true}');
  expect(s.reset).toThrow('snapshot differs');
  expect(fs.readFileSync(join(s.snapshot, 'owned', 'a.json'), 'utf8')).toBe('{"resolved":false}');
  fs.writeFileSync(join(s.store.directory, 'owned', 'a.json'), '{"resolved":false}');
  expect(s.reset().applied).toBe(true);
  expect(s.store.read()).toMatchObject({ lifecycle: 'uninitialized', stop: { active: true } });
});

it('resumes destructive deletion from its saved apply phase without recopying a partial active store', () => {
  const s = records(), original = vi.mocked(fs.rmSync).getMockImplementation()!;
  const interrupt = interruptOnce(join(s.store.directory, 'owned', 'b.json'), 'delete interrupted');
  vi.mocked(fs.rmSync).mockImplementation((path, options) => {
    interrupt(path);
    return original(path, options);
  });
  onTestFinished(() => { vi.mocked(fs.rmSync).mockImplementation(original); });
  expect(s.reset).toThrow('delete interrupted');
  expect(s.store.read()?.maintenance?.phase).toBe('apply');
  expect(fs.existsSync(join(s.store.directory, 'owned', 'a.json'))).toBe(false);
  expect(s.reset().applied).toBe(true);
  expect(s.store.read()?.maintenance).toBeUndefined();
  for (const file of ['a.json', 'b.json']) expect(fs.readFileSync(join(s.snapshot, 'owned', file), 'utf8')).toBe('{"resolved":false}');
});

it.each(['empty', 'core-copied', 'unknown', 'different-core'])('handles a pre-journal snapshot boundary with %s contents', contents => {
  const s = records(); fs.mkdirSync(s.snapshot, { mode: 0o700 });
  if (contents === 'core-copied' || contents === 'different-core') {
    fs.copyFileSync(join(s.store.directory, 'state.json'), join(s.snapshot, 'state.json'));
    if (contents === 'different-core') fs.appendFileSync(join(s.snapshot, 'state.json'), ' ');
  }
  if (contents === 'unknown') fs.writeFileSync(join(s.snapshot, 'unknown'), 'preserve');
  if (contents === 'unknown' || contents === 'different-core') expect(s.reset).toThrow('Snapshot already exists');
  else expect(s.reset().applied).toBe(true);
});

it('refuses absent state and refuses reset if it disappears after preview before writer admission', () => {
  const missing = stateInstallation();
  expect(() => cleanState(missing.config, true)).toThrow('State missing');
  expect(() => resetState(missing.config, 'all', 'destroy:consumer:all')).toThrow('State missing');
  const s = records(), original = vi.mocked(fs.mkdirSync).getMockImplementation()!;
  vi.mocked(fs.mkdirSync).mockImplementationOnce((...args) => {
    const result = original(...args); fs.rmSync(join(s.store.directory, 'state.json')); return result;
  });
  expect(s.reset).toThrow('State disappeared');
  expect(s.store.read()).toBeUndefined();
});
