import { assertBudget } from '../fixtures/github-budget.js';
import { configuration } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import * as child from 'node:child_process';
import { runCli } from '../../src/cli/cli.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it('keeps desired show/set local after removal of the legacy overlay writer', () => {
  const temp = temporaryDirectory('config-budget-');
  try {
    const config = configuration();
    config.operational = { driver: 'github-variables' };
    writeFileSync(temp.path + '/config.json', JSON.stringify(config));
    vi.mocked(child.execFileSync).mockReturnValue('');
    const args = ['config', '--config', temp.path + '/config.json', '--project', 'example'];
    assertBudget('operational config show', () => runCli([...args, 'show'], () => {}));
    delete config.operational; writeFileSync(temp.path + '/config.json', JSON.stringify(config));
    assertBudget('operational config set', () => runCli([...args, 'set', '--role', 'coordinator', '--session', 'actual', '--key', 'ci.runners', '--value', '2'], () => {}));
    expect(child.execFileSync).not.toHaveBeenCalled();
  } finally { temp.remove(); }
});
