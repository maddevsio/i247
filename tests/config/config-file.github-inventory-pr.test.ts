import { data, run, verbState } from '../fixtures/task-verb-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import * as child from 'node:child_process';
import { it, vi } from 'vitest';
import * as configFile from '../../src/config/config-file.js';
import { runCli } from '../../src/cli/cli.js';

it('binds exact-head PR observation, publication and compatibility gates to native CI reads', () => {
  const f = verbState.f;
  f.ciSpy.mockRestore();
  f.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'Run CI', requiredForDelivery: true });
  const evidence = data.nativeCiEvidence();
  vi.mocked(child.spawnSync).mockImplementation((_cmd, args) => {
    const endpoint = String(args!.filter(value => value !== '--include').at(-1));
    let value;
    if (endpoint.endsWith('/pulls/17')) value = f.pull;
    else if (endpoint.includes('/workflows/')) value = { total_count: 1, workflow_runs: [evidence.run] };
    else if (endpoint.includes('/jobs?')) value = { total_count: 1, jobs: evidence.jobs };
    else value = evidence.run;
    return { status: 0, stdout: JSON.stringify(value) } as ReturnType<typeof child.spawnSync>;
  });
  vi.spyOn(configFile, 'loadConfig').mockImplementation(() => f.config);
  const args = ['--config', 'fixture.yaml', '--pr', '17', '--issue', '8'];
  assertBudget('exact-head PR status', () => runCli(['pr-status', ...args], () => {}));
  run('task-impl', { pr: 17, summary: 'Done' });
  f.pull.draft = false;
  f.pull.body = 'Human context';
  const writer = ['--role', 'implementer', '--session', data.actors.implementer.sessionId];
  assertBudget('publish PR readiness', () => runCli(['pr-status-update', ...args, ...writer], () => {}));
  for (const [verb, scenario] of [['pr-check', 'pr-check ready candidate'], ['task-deliver', 'task-deliver ready candidate']]) {
    assertBudget(scenario, () => runCli([verb, ...args, ...writer, '--sha', data.candidateSha], () => {}));
  }
});
