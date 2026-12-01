import { nativeCiResponse } from '../fixtures/ci-evidence.js';
import { add, queueState, run, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import * as child from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { labelSettings } from '../fixtures/pr-label-fixture.js';
import { githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';

it('binds a full queue delivery including actual native CI and bulk GraphQL label refresh', async () => {
  await withQueueRoot(async () => {
    add(1);
    vi.mocked(ci.ciSnapshot).mockRestore();
    queueState.config.githubReadiness!.stateLabels = labelSettings().stateLabels;
    const evidence = nativeCiEvidence();
    vi.mocked(child.spawnSync).mockImplementation((_cmd, args) => {
      const endpoint = String(args!.filter(value => value !== '--include').at(-1));
      const value = endpoint.endsWith('/pulls/1') ? queueState.pulls.get(1) : nativeCiResponse(endpoint, evidence);
      return { status: 0, stdout: JSON.stringify(value) } as ReturnType<typeof child.spawnSync>;
    });
    const real = vi.mocked(child.execFileSync).getMockImplementation()!;
    vi.mocked(child.execFileSync).mockImplementation((...args) => {
      const query = args[1]?.[1] === 'graphql' ? readGithubInput(args[2], githubGraphqlInputSchema).query : '';
      return query.includes('pullRequests(first:100,states:OPEN)')
        ? JSON.stringify({ data: { repository: { label: { id: 'label-needs-update' }, pullRequests: { nodes: [], pageInfo: { hasNextPage: false } } }, rateLimit: { cost: 2 } } }) : real(...args);
    });
    await assertBudget('queue one ready candidate', async () => {
      const result = await run();
      expect(result.entries[0], JSON.stringify(result)).toMatchObject({ status: 'delivered' });
    });
  });
});
