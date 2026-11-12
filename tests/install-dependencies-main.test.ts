import { expect, it, vi } from 'vitest';
import { installDependencies } from '../src/install-dependencies.ts';

vi.mock('../src/install-dependencies.ts', () => ({ installDependencies: vi.fn() }));

it('forwards bootstrap mode and the installation exit status', async () => {
  const original = process.argv;
  try {
    process.argv = ['node', 'install-dependencies-main.ts', 'setup'];
    vi.mocked(installDependencies).mockReturnValue(1);
    await import('../src/install-dependencies-main.js');
    expect(installDependencies).toHaveBeenCalledWith('setup');
    expect(process.exitCode).toBe(1);
  } finally { process.argv = original; process.exitCode = 0; }
});
