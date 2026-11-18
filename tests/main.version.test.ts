import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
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
