import { add, queueState, run, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import * as child from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { labelSettings } from '../fixtures/pr-label-fixture.js';

it('binds a full queue delivery including actual native CI and bulk GraphQL label refresh', async () => {
  await withQueueRoot(async () => {
    add(1);
    vi.mocked(ci.ciSnapshot).mockRestore();
    queueState.config.githubReadiness!.stateLabels = labelSettings().stateLabels;
    const evidence = nativeCiEvidence();
    vi.mocked(child.spawnSync).mockImplementation((_cmd, args) => {
      const endpoint = String(args!.filter(value => value !== '--include').at(-1));
      let value;
      if (endpoint.endsWith('/pulls/1')) value = queueState.pulls.get(1);
      else if (endpoint.includes('/workflows/')) value = { total_count: 1, workflow_runs: [evidence.run] };
      else if (endpoint.includes('/jobs?')) value = { total_count: 1, jobs: evidence.jobs };
      else value = evidence.run;
      return { status: 0, stdout: JSON.stringify(value) } as ReturnType<typeof child.spawnSync>;
    });
    const real = vi.mocked(child.execFileSync).getMockImplementation()!;
    vi.mocked(child.execFileSync).mockImplementation((...args) => {
      const query = args[1]?.[1] === 'graphql' ? JSON.parse(String(args[2]?.input)).query : '';
      return query.includes('pullRequests(first:100,states:OPEN)')
        ? JSON.stringify({ data: { repository: { label: { id: 'label-needs-update' }, pullRequests: { nodes: [], pageInfo: { hasNextPage: false } } }, rateLimit: { cost: 1 } } }) : real(...args);
    });
    await assertBudget('queue one ready candidate', async () => {
      const result = await run();
      expect(result.entries[0], JSON.stringify(result)).toMatchObject({ status: 'delivered' });
    });
  });
});
