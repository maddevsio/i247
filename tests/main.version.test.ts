import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it, vi } from 'vitest';

vi.mock('node:child_process');

it('prints the installed checkout revision before dependency preparation', async () => {
  const argv = process.argv;
  const launcher = resolve('bin/i247.mjs');
  const revision = 'a'.repeat(40);
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: `${revision}\n` } as ReturnType<typeof spawnSync>);
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('version exit'); });
  try {
    process.argv = [process.execPath, launcher, '--version'];
    vi.resetModules();
    await expect(import(pathToFileURL(launcher).href)).rejects.toThrow('version exit');
    expect(output).toHaveBeenCalledWith(`${revision}\n`);
    expect(exit).toHaveBeenCalledWith(0);
    expect(spawnSync).toHaveBeenCalledExactlyOnceWith('git', ['rev-parse', 'HEAD'], expect.objectContaining({ cwd: process.cwd() }));
  } finally { process.argv = argv; vi.restoreAllMocks(); }
});
