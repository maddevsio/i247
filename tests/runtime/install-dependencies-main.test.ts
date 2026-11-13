import { spawnSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { installDependencies } from '../../src/runtime/install-dependencies.ts';

vi.mock('../../src/runtime/install-dependencies.ts', () => ({ installDependencies: vi.fn() }));
vi.mock('node:child_process');
afterEach(() => { vi.restoreAllMocks(); vi.resetModules(); process.exitCode = 0; });

it('runs within its existing group and forwards the bootstrap mode and status', async () => {
  const original = process.argv;
  vi.spyOn(process, 'kill').mockReturnValue(true);
  try {
    process.argv = ['node', 'install-dependencies-main.ts', 'setup'];
    vi.mocked(installDependencies).mockReturnValue(1);
    await import('../../src/runtime/install-dependencies-main.js');
    expect(installDependencies).toHaveBeenCalledWith('setup', -process.pid);
    expect(process.exitCode).toBe(1);
  } finally { process.argv = original; }
});

it.each([0, null])('creates a dedicated group before locking, returning child status %s', async status => {
  vi.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(new Error('no group'), { code: 'ESRCH' }); });
  vi.mocked(spawnSync).mockReturnValue({ status } as ReturnType<typeof spawnSync>);
  await import('../../src/runtime/install-dependencies-main.js');
  expect(spawnSync).toHaveBeenCalledWith(process.execPath, [...process.execArgv, process.argv[1], process.argv[2]], {
    detached: true, stdio: 'inherit',
  });
  expect(process.exitCode).toBe(status ?? 1);
});

it('preserves unexpected group observation failures without launching npm', async () => {
  const error = new Error('group observation denied');
  vi.spyOn(process, 'kill').mockImplementation(() => { throw error; });
  await expect(import('../../src/runtime/install-dependencies-main.js')).rejects.toBe(error);
});
