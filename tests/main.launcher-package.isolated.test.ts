import * as fs from 'node:fs';
import * as child from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { savedStamp } from '../scripts/build/launcher-state.mjs';
import { temporaryDirectory } from './fixtures/temp-directory.js';

vi.mock('node:child_process');
vi.mock('node:fs', { spy: true });
let temp: ReturnType<typeof temporaryDirectory>;

beforeEach(() => {
  temp = temporaryDirectory('launcher-package-');
  fs.mkdirSync(join(temp.path, '.git'));
  vi.mocked(child.spawnSync).mockImplementation((_command, args) => {
    const operation = (args as string[])[0];
    if (operation === 'node_modules/typescript/bin/tsc') {
      const output = join(temp.path, '.i247-build-output');
      fs.mkdirSync(output);
      fs.writeFileSync(join(output, 'main.js'), '// compiled');
    }
    return { status: 0, stdout: operation === 'rev-parse' ? 'a'.repeat(40) : '' } as ReturnType<typeof child.spawnSync>;
  });
});

afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); temp.remove(); });

it('packages only an unchanged clean source revision', async () => {
  const buildPath = resolve('scripts/build/build.mjs');
  const argv = process.argv;
  const cwd = process.cwd();
  const spawn = vi.mocked(child.spawnSync);
  const original = spawn.getMockImplementation()!;
  async function pack() {
    vi.resetModules();
    await import(pathToFileURL(buildPath).href);
  }
  try {
    process.argv = [process.execPath, buildPath, '--package'];
    process.chdir(temp.path);
    spawn.mockImplementationOnce(original).mockImplementationOnce(original).mockImplementationOnce(original)
      .mockReturnValueOnce({ status: 0, stdout: ' M README.md' } as ReturnType<typeof child.spawnSync>);
    await expect(pack()).rejects.toThrow('clean source checkout');
    await pack();
    expect(savedStamp(join(temp.path, 'dist/release.json'))).toEqual({ sha: 'a'.repeat(40), origin: 'source' });
    let revisions = 0;
    spawn.mockImplementation((...args) => args[1]?.[0] === 'rev-parse' && ++revisions === 3
      ? { status: 0, stdout: 'b'.repeat(40) } as ReturnType<typeof child.spawnSync> : original(...args));
    await expect(pack()).rejects.toThrow('Source revision changed');
    revisions = 0;
    spawn.mockImplementation((...args) => args[1]?.[0] === 'rev-parse' && ++revisions === 1
      ? { status: 0, stdout: 'b'.repeat(40) } as ReturnType<typeof child.spawnSync> : original(...args));
    await expect(pack()).rejects.toThrow('Source revision changed');
  } finally { process.argv = argv; process.chdir(cwd); }
});
