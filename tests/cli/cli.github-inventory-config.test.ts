import { assertBudget } from '../fixtures/github-budget.js';
import { configuration } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import * as child from 'node:child_process';
import { runCli } from '../../src/cli/cli.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it('keeps desired editing local and requires repository authority for GitHub operations', async () => {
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
    delete config.githubReadiness;
    const file = temp.path + '/config.json'; writeFileSync(file, JSON.stringify(config));
    const { githubCommandContext } = await import('../../src/cli/github-cli-context.js');
    const { issueWriter } = await import('../../src/findings/finding-authority.js');
    const { retainedOperation } = await import('../../src/publication/mutation-retry.js');
    const startup = { config: file, project: config.id, role: 'coordinator', session: 'actual-session', issue: '8' };
    expect(() => githubCommandContext(startup, false)).toThrow('readiness contract');
    expect(() => issueWriter(startup, 'task.create')).toThrow('repository');
    expect(() => issueWriter({ ...startup, project: 'foreign' }, 'task.create')).toThrow('repository');
    expect(() => retainedOperation(config, { projectId: config.id, issue: 8, requestId: 'unavailable', action: 'retry' }, 'github.update')).toThrow('BODY contract');
    expect(child.execFileSync).not.toHaveBeenCalled();
  } finally { temp.remove(); }
});
