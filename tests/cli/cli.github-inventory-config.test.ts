import { assertBudget } from './github-budget.js';
import { configuration } from './fixture.js';
import { temporaryDirectory } from './temp-directory.js';
import { it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import * as child from 'node:child_process';
import { runCli } from '../src/cli.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it('accounts the actual GitHub-variable show and set transports, including opaque pagination cost', () => {
  const temp = temporaryDirectory('config-budget-');
  try {
    const config = configuration();
    config.projects.example.operational = { driver: 'github-variables' };
    writeFileSync(temp.path + '/config.json', JSON.stringify(config));
    vi.mocked(child.execFileSync).mockReturnValue('');
    const args = ['config', '--config', temp.path + '/config.json', '--project', 'example'];
    assertBudget('operational config show', () => runCli([...args, 'show'], () => {}));
    assertBudget('operational config set', () => runCli([...args, 'set', '--role', 'coordinator', '--session', 'actual', '--key', 'ci.runners', '--value', '2'], () => {}));
  } finally { temp.remove(); }
});
