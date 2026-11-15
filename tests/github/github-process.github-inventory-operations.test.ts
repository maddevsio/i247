import { assign, data, run, verbState } from '../fixtures/task-verb-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import * as child from 'node:child_process';
import * as github from '../../src/github/github-process.js';
import { it, vi } from 'vitest';
import { handover } from '../../src/bootstrap/handover.js';
import { runCli } from '../../src/cli/cli.js';
import * as configFile from '../../src/config/config-file.js';

it('binds task status and handover to owned assigned issue reads without a candidate', () => {
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(verbState.f.config);
  assertBudget('assigned task status', () => runCli(['task-status', '--config', 'fixture.yaml', '--project', 'example', '--issue', '8'], () => {}));
  const issues = verbState.f.issues;
  for (const key of [...issues.keys()]) if (key !== 8) issues.delete(key);
  issues.get(8)!.labels = [{ name: 'waiting' }];
  assertBudget('one assigned task handover', () => handover(verbState.f.config, 'example', 'coordinator', 'root'));
  assertBudget('explicit task inventory handover', () => handover(verbState.f.config, 'example', 'coordinator', 'root', true));
});
it('binds assignment, release, start, reconciliation and readiness publications', () => {
  assertBudget('triage sinking task', () => run('task-triage', { action: 'keep', reason: 'Deliver this scope' }, data.actors.coordinator));
  assertBudget('start assigned task', () => run('task-start'));
  verbState.f.issues.get(8)!.body += '\nChanged requirements.\n';
  assertBudget('reconcile changed requirements', () => run('task-reconcile'));
  vi.mocked(github.githubCore).mockRestore();
  vi.mocked(child.spawnSync).mockReturnValue({ status: 0, stdout: JSON.stringify({ resources: { core: { remaining: 5000, limit: 5000, reset: 2000000000 }, graphql: { remaining: 5000, limit: 5000, reset: 2000000000 } } }) } as ReturnType<typeof child.spawnSync>);
  assertBudget('assign reviewer', () => assign());
  assertBudget('release implementer', () => run('task-release', { targetRole: 'implementer' }, data.actors.coordinator));
  verbState.f.issues.get(11)!.labels = [{ name: 'waiting' }, { name: 'priority:high' }];
  verbState.f.issues.get(11)!.body = data.header('—');
  assertBudget('ready unassigned task', () => run('task-ready', { issue: 11 }, data.actors.coordinator));
});
