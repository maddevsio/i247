import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { z } from 'zod';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { directoryHealth, directoryInventory } from '../../src/state/directory-health.js';
import { cleanState } from '../../src/state/state-maintenance.js';

const schema = z.strictObject({ resolved: z.boolean(), expiresAt: z.number() });
function ownedArea() {
  return { name: 'owned', validate: (value: unknown) => schema.safeParse(value).success,
    disposable: vi.fn((value: unknown, now: number) => { const record = schema.parse(value); return record.resolved && record.expiresAt <= now; }) };
}

it('checks actual owned schemas and expiry while preserving pending, malformed, unknown and symlinked data', () => {
  const s = stateInstallation(); s.store.initialize();
  const area = ownedArea(), directory = join(s.store.directory, 'owned'); mkdirSync(directory, { mode: 0o700 });
  const records = { 'expired.json': { resolved: true, expiresAt: 10 }, 'pending.json': { resolved: false, expiresAt: 10 }, 'fresh.json': { resolved: true, expiresAt: 200 } };
  for (const [name, value] of Object.entries(records)) writeFileSync(join(directory, name), JSON.stringify(value), { mode: 0o600 });
  writeFileSync(join(directory, 'bad.json'), 'not JSON', { mode: 0o600 });
  writeFileSync(join(directory, 'invalid.json'), '{}', { mode: 0o600 });
  writeFileSync(join(s.store.directory, 'unknown'), 'preserve');
  const outside = join(s.temp.path, 'outside.json'); writeFileSync(outside, JSON.stringify({ resolved: true, expiresAt: 0 }));
  symlinkSync(outside, join(directory, 'link.json'));
  const health = directoryHealth(s.config, [area], 100);
  expect(health.files.filter(file => file.eligible).map(file => file.path)).toEqual(['owned/expired.json']);
  expect(health.violations).toEqual(expect.arrayContaining(['malformed: owned/bad.json', 'malformed: owned/invalid.json', 'symlink: owned/link.json', 'unknown: unknown']));
  expect(area.disposable).toHaveBeenCalledWith({ resolved: false, expiresAt: 10 }, 100);
  const now = vi.spyOn(Date, 'now').mockReturnValue(100); onTestFinished(() => now.mockRestore());
  expect(cleanState(s.config, true, [area]).selected).toEqual(['owned/expired.json']);
  expect(readFileSync(outside, 'utf8')).toContain('true');
  expect(readFileSync(join(directory, 'pending.json'), 'utf8')).toContain('false');
  expect(readFileSync(join(s.store.directory, 'unknown'), 'utf8')).toBe('preserve');
});

it('bounds entries and parsing bytes, reports privacy violations and refuses incomplete cleanup', () => {
  const s = stateInstallation(); s.store.initialize();
  const area = ownedArea(), directory = join(s.store.directory, 'owned'); mkdirSync(directory, { mode: 0o755 });
  writeFileSync(join(directory, 'record.json'), JSON.stringify({ resolved: true, expiresAt: 0 }), { mode: 0o644 });
  mkdirSync(join(s.store.directory, 'unknown-directory')); writeFileSync(join(s.store.directory, 'unknown-directory', 'unknown'), 'preserve');
  expect(directoryHealth(s.config, [area]).violations).toEqual(expect.arrayContaining(['Owned directory is not private: owned', 'Owned data is not private: owned/record.json', 'Unknown directory: unknown-directory']));
  s.config.state.maxFiles = 1;
  expect(() => cleanState(s.config, true, [area])).toThrow('entry budget');
  s.config.state.maxFiles = 3;
  expect(directoryHealth(s.config, [area]).complete).toBe(false);
  expect(() => cleanState(s.config, true, [area])).toThrow('Cleanup inventory incomplete');
  s.config.state.maxFiles = 100;
  s.config.state.maxAreaBytes = 1; s.config.state.maxBytes = 1;
  area.disposable.mockClear();
  const bounded = directoryHealth(s.config, [area]);
  expect(bounded.violations).toEqual(expect.arrayContaining(['Total byte budget exceeded', 'Area byte budget exceeded: owned']));
  expect(area.disposable).not.toHaveBeenCalled();
  expect(bounded.files.every(file => !file.eligible)).toBe(true);
  chmodSync(s.store.directory, 0o755);
  expect(directoryInventory(s.config, s.store.directory, [area]).violations).toContain('Managed directory is not private (0700 required)');
});

it('reports a non-directory managed path and refuses nonregular core records before reading them', () => {
  const s = stateInstallation(); writeFileSync(s.store.directory, 'preserve');
  expect(directoryHealth(s.config).violations).toContain('Managed path is not a directory');
  const another = stateInstallation(); mkdirSync(join(another.store.directory, 'state.json'), { recursive: true, mode: 0o700 });
  expect(() => another.store.read()).toThrow('regular file');
  expect(directoryHealth(another.config).valid).toBe(false);
  execFileSync('mkfifo', [join(another.store.directory, 'pipe')]);
  expect(directoryHealth(another.config).violations).toContain('invalid-type: pipe');
});

it('counts a constructor-named owned area with finite independent byte budgets', () => {
  const s = stateInstallation(); s.store.initialize();
  const area = { ...ownedArea(), name: 'constructor' }, content = '{"resolved":false,"expiresAt":0}';
  mkdirSync(join(s.store.directory, area.name), { mode: 0o700 });
  writeFileSync(join(s.store.directory, area.name, 'record.json'), content, { mode: 0o600 });
  const observed = directoryHealth(s.config, [area]);
  expect(observed.bytes['constructor']).toBe(Buffer.byteLength(content));
  expect(Number.isFinite(observed.totalBytes)).toBe(true);
  s.config.state.maxAreaBytes = Buffer.byteLength(content) - 1;
  expect(directoryHealth(s.config, [area]).violations).toContain('Area byte budget exceeded: constructor');
});
