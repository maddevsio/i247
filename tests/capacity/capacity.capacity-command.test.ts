import { config, directory, execute, external } from '../fixtures/capacity-command-fixture.js';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as capacity from '../../src/capacity/capacity.js';

it('enforces the real subprocess output limit without returning emitted secrets', async () => {
  execute.mockRestore();
  config.capacitySource!.command = [process.execPath, '-e', "process.stdout.write('PRIVATE'.repeat(20000))"];
  const result = await capacity.capacitySnapshot(config);
  expect(result).toMatchObject({ status: 'unknown', reason: 'output_limit', products: [] });
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
});

it('executes a real bounded capacity source without invoking a compiler', async () => {
  execute.mockRestore();
  const path = join(directory, 'command.cjs');
  const value = external();
  vi.mocked(Date.now).mockRestore();
  for (const key of ['MAKEFLAGS', 'MFLAGS', 'MAKELEVEL']) vi.stubEnv(key, 'inherited-make-value');
  vi.stubEnv('CAPACITY_ENV_TEST', 'preserved');
  writeFileSync(path, `if (['MAKEFLAGS', 'MFLAGS', 'MAKELEVEL'].some(key => key in process.env) || process.env.CAPACITY_ENV_TEST !== 'preserved') process.exit(2); const value=${JSON.stringify(value)}; value.generated_at=new Date().toISOString(); value.local_cli[0].quota.observed_at=value.generated_at; process.stdout.write(JSON.stringify(value));`);
  config.capacitySource!.command = [process.execPath, path];
  expect(await capacity.capacitySnapshot(config)).toMatchObject({ source: 'command', status: 'available', freshness: 'fresh' });
}, 15000);
