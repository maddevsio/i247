import { expect, it, vi } from 'vitest';
import * as child from 'node:child_process';
import { execute, successful } from '../../tools/hol/process.ts';

vi.mock('node:child_process', { spy: true });

it('preserves bounded command status and keeps failure diagnostics safe', () => {
  const request = { cwd: '/fixture', timeout: 2, reason: 'fixture command' };
  const spawn = vi.mocked(child.spawnSync);
  const result = (status: number | null, code?: string) => {
    const error = code ? Object.assign(new Error('private'), { code }) : undefined;
    spawn.mockReturnValueOnce({ status, stdout: Buffer.from('fixture'), error } as ReturnType<typeof child.spawnSync>);
  };
  result(0);
  expect(successful('git', ['status'], request).toString()).toBe('fixture');
  expect(spawn.mock.calls[0]).toMatchObject(['git', ['status'], {
    shell: false, cwd: '/fixture', timeout: 2, stdio: ['pipe', 'pipe', 'ignore'],
  }]);
  result(1);
  expect(() => successful('git', [], request)).toThrow('fixture command failed');
  result(null);
  expect(() => execute('git', [], request)).toThrow('fixture command unavailable');
  result(null, 'ENOENT');
  expect(() => execute('git', [], request)).toThrow('fixture command unavailable');
  result(null, 'ETIMEDOUT');
  expect(() => execute('git', [], request)).toThrow('fixture command timed out');
});
