import { afterEach, expect, it, vi } from 'vitest';
import * as files from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { cliCommand, nodeEnvironment } from '../../src/runtime/cli-command.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:fs', { spy: true });

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks(); vi.restoreAllMocks(); });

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
  for (const command of [['/explicit/codex', '--flag'], ['./t3']]) {
    expect(cliCommand(command)).toBe(command);
  }
});


it('uses the current node and adjacent npm scripts on Unix and Windows', () => {
  expect(cliCommand(['node', 'script'])).toEqual([process.execPath, 'script']);
  for (const platform of ['linux', 'darwin', 'win32']) {
    vi.stubGlobal('process', { ...process, platform });
    for (const name of ['npm', 'npx']) {
      const script = platform === 'win32' ? join(dirname(process.execPath), 'node_modules', 'npm', 'bin', `${name}-cli.js`) : join(dirname(process.execPath), name);
      expect(cliCommand([name, 'run'])).toEqual([process.execPath, script, 'run']);
    }
  }
});

it('prefixes node for env shebangs and keeps the existing PATH spelling', () => {
  expect(nodeEnvironment({ Path: '/minimal', OTHER: 'same' })).toEqual({ Path: dirname(process.execPath) + delimiter + '/minimal', OTHER: 'same' });
  expect(nodeEnvironment({})).toEqual({ PATH: dirname(process.execPath) });
});
