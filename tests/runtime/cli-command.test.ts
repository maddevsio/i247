import { afterEach, expect, it, vi } from 'vitest';
import * as files from 'node:fs';
import { dirname, join } from 'node:path';
import { cliCommand } from '../../src/runtime/cli-command.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:fs', { spy: true });

afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); vi.restoreAllMocks(); });

it.each(['t3', 'codex', 'claude'])('resolves %s in ordered install locations with minimal PATH and fake HOME/npm prefix', name => {
  const directory = temporaryDirectory('cli-command-');
  vi.stubEnv('HOME', directory.path);
  vi.stubEnv('PATH', directory.path + '/minimal');
  vi.stubEnv('npm_config_prefix', directory.path + '/npm');
  const candidates = [directory.path + '/minimal/' + name];
  if (name === 't3') candidates.push(directory.path + '/.t3/bin/' + name);
  candidates.push(directory.path + '/.local/bin/' + name, directory.path + '/npm/bin/' + name, directory.path + '/npm/' + name);
  try {
    for (const path of candidates) {
      files.mkdirSync(dirname(path), { recursive: true });
      files.writeFileSync(path, '', { mode: 0o755 });
    }
    for (const path of candidates) {
      expect(cliCommand([name, 'argument'])).toEqual([path, 'argument']);
      files.unlinkSync(path);
    }
    vi.spyOn(files, 'accessSync').mockImplementation(path => {
      if (path !== join(dirname(process.execPath), name)) throw new Error('missing');
    });
    expect(cliCommand([name])).toEqual([join(dirname(process.execPath), name)]);
  } finally { directory.remove(); }
});

it('uses uppercase npm prefix or the default user prefix, and preserves unresolved and explicit commands', () => {
  vi.stubEnv('HOME', '/fake-home');
  vi.stubEnv('PATH', undefined);
  vi.stubEnv('npm_config_prefix', '');
  vi.stubEnv('NPM_CONFIG_PREFIX', '/fake-prefix');
  const access = vi.spyOn(files, 'accessSync').mockImplementation(path => {
    if (path !== '/fake-prefix/bin/codex') throw new Error('missing');
  });
  expect(cliCommand(['codex'])).toEqual(['/fake-prefix/bin/codex']);
  vi.stubEnv('NPM_CONFIG_PREFIX', '');
  access.mockImplementation(path => {
    if (path !== '/fake-home/.npm-global/bin/codex') throw new Error('missing');
  });
  expect(cliCommand(['codex'])).toEqual(['/fake-home/.npm-global/bin/codex']);
  access.mockImplementation(() => { throw new Error('missing'); });
  expect(cliCommand(['t3', '--flag'])).toEqual(['t3', '--flag']);
  for (const command of [['/explicit/codex', '--flag'], ['node', 't3.js'], ['./t3']]) {
    expect(cliCommand(command)).toBe(command);
  }
});
