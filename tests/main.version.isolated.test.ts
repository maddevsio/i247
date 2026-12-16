import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runCli } from '../src/cli/cli.js';
import { renderVersion } from '../src/runtime/version-info.mjs';
import { expect, it, vi } from 'vitest';

vi.mock('node:child_process');
vi.mock('node:fs', { spy: true });

it.each(['checkout', 'package', 'unidentified package'])('prints the exact revision before preparation for %s', async source => {
  const argv = process.argv;
  const launcher = resolve('bin/i247.mjs');
  const release = resolve('dist/release.json');
  const revision = 'a'.repeat(40);
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: `${revision}\n` } as ReturnType<typeof spawnSync>);
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('version exit'); });
  if (source !== 'checkout') {
    vi.spyOn(fs, 'existsSync').mockImplementation(path => path === release && source === 'package');
    const read = fs.readFileSync;
    vi.spyOn(fs, 'readFileSync').mockImplementation((path, ...args) =>
      path === release ? JSON.stringify({ sha: revision }) : read(path, ...args));
  }
  try {
    process.argv = [process.execPath, launcher, '--version'];
    vi.resetModules();
    const launched = import(pathToFileURL(launcher).href);
    if (source === 'unidentified package') {
      await expect(launched).rejects.toThrow('Package requires a full source SHA');
      expect(output).not.toHaveBeenCalled();
    } else {
      await expect(launched).rejects.toThrow('version exit');
      expect(output).toHaveBeenCalledWith(`${revision}\n`);
      expect(exit).toHaveBeenCalledWith(0);
    }
    if (source === 'checkout') expect(spawnSync).toHaveBeenCalledExactlyOnceWith('git', ['rev-parse', 'HEAD'], expect.objectContaining({ cwd: process.cwd() }));
    else expect(spawnSync).not.toHaveBeenCalled();
  } finally { process.argv = argv; vi.restoreAllMocks(); vi.clearAllMocks(); }
});

it.each([
  ['checkout', undefined, 'source'],
  ['package', 'release', 'release'],
  ['package', 'source', 'source'],
  ['package', undefined, 'unknown'],
  ['package', 'other', 'unknown'],
])('reports both offline formats for %s with stamp %s', async (kind, stamp, origin) => {
  const oldArgv = process.argv;
  const launcher = resolve('bin/i247.mjs');
  const sha = 'e'.repeat(40);
  const version = '0.1.2';
  vi.mocked(execFileSync).mockReturnValue(sha + '\n');
  const present = fs.existsSync;
  vi.spyOn(fs, 'existsSync').mockImplementation(path => path === resolve('.git') ? kind === 'checkout' : present(path));
  const read = fs.readFileSync;
  vi.spyOn(fs, 'readFileSync').mockImplementation((path, ...args) => {
    if (path === resolve('dist/release.json')) return JSON.stringify({ sha, origin: stamp });
    if (path === resolve('package.json')) return JSON.stringify({ version });
    return read(path, ...args);
  });
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('version exit'); });
  try {
    const formats = new Map([
      ['text', `i247 ${version} (${origin}, ${sha})\n`],
      ['json', JSON.stringify({ version, origin, sha }, null, 2) + '\n'],
    ]);
    for (const [format, expected] of formats) {
      process.argv = [process.execPath, launcher, 'version', ...format === 'json' ? ['--format', format] : []];
      vi.resetModules();
      await expect(import(pathToFileURL(launcher).href)).rejects.toThrow('version exit');
      expect(output).toHaveBeenLastCalledWith(expected);
      if (kind === 'package') expect(renderVersion(process.cwd(), format)).toBe(expected);
    }
    if (kind === 'checkout') {
      process.argv = [process.execPath, launcher, 'version', '--format', 'html'];
      vi.resetModules();
      await expect(import(pathToFileURL(launcher).href)).rejects.toThrow('Output format must be text or json');
      const write = vi.fn<(content: string) => void>();
      await runCli(['version', '--format', 'json'], write);
      expect(write).toHaveBeenLastCalledWith(formats.get('json'));
      await runCli(['version', '--schema'], write);
      const schema = JSON.parse(write.mock.lastCall![0]) as { output: { required: string[] } };
      expect(schema.output.required).toEqual(['sha', 'version', 'origin']);
      vi.mocked(execFileSync).mockReturnValueOnce('invalid');
      expect(() => renderVersion(process.cwd())).toThrow('Package requires a full source SHA');
    }
    expect(spawnSync).not.toHaveBeenCalled();
    expect(execFileSync).toHaveBeenCalledTimes(kind === 'checkout' ? 4 : 0);
  } finally { process.argv = oldArgv; vi.restoreAllMocks(); vi.clearAllMocks(); }
});

it.each([
  ['--config', 'version', 'hello'],
  ['--schema', 'version'],
  ['--role', 'version', 'briefing'],
])('leaves %j on the regular CLI path', async (...args) => {
  const argv = process.argv;
  const launcher = resolve('bin/i247.mjs');
  vi.spyOn(fs, 'existsSync').mockReturnValue(false);
  try {
    process.argv = [process.execPath, launcher, ...args];
    vi.resetModules();
    await expect(import(pathToFileURL(launcher).href)).rejects.toThrow('Package is missing compiled dist/main.js');
  } finally { process.argv = argv; vi.restoreAllMocks(); }
});
