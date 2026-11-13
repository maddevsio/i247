import { spawnSync } from 'node:child_process';
import { it, vi } from 'vitest';
import { assertBudget } from '../fixtures/github-budget.js';
import { runCli } from '../../src/cli/cli.js';
import { scopedConfigFile } from '../fixtures/fixture.js';
import { githubNativeSpawn } from '../../src/github/github-native.js';
const file = scopedConfigFile();

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
it('binds local help/catalog/inventory and the preinstall auth boundary', () => {
  assertBudget('local help', () => runCli(['help'], () => {}));
  assertBudget('local inventory', () => runCli(['github-inventory'], () => {}));
  assertBudget('local command help', () => runCli(['command-help', 'task-update', '--config', file.path, '--project', 'example', '--role', 'implementer'], () => {}));
  vi.mocked(spawnSync).mockReturnValue({ status: 0 } as ReturnType<typeof spawnSync>);
  assertBudget('setup auth observation', () => githubNativeSpawn('gh', ['auth', 'status'], { encoding: 'utf8' }));
});
