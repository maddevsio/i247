import { expect, it, vi } from 'vitest';
import { countGithubCall, recordGraphqlCost, withGithubCommand } from '../../src/github/github-accounting.js';

it('counts primary GraphQL cost independently of HTTP POST and secondary mutation points', async () => {
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  recordGraphqlCost(3); countGithubCall('gh', ['api', 'graphql']);
  await withGithubCommand(() => {
    countGithubCall('gh', ['api', 'graphql', '--method', 'POST'], 'query{read}'); recordGraphqlCost(4);
    countGithubCall('gh', ['api', 'graphql', '--method', 'POST'], 'mutation{write}'); recordGraphqlCost(1);
    recordGraphqlCost(null); recordGraphqlCost(-1); recordGraphqlCost(1.5);
  });
  expect(stderr).toHaveBeenCalledWith('github calls: 2 (writes 1) · REST 0 · GraphQL 2 · graphql points: 5+unknown\n');
  stderr.mockRestore();
});
it('tags a GraphQL request even when its process input is absent', async () => {
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await withGithubCommand(() => { countGithubCall('gh', ['api', 'graphql']); });
  expect(stderr).toHaveBeenCalledWith('github calls: 1 (writes 0) · REST 0 · GraphQL 1 · graphql points: 0\n');
  stderr.mockRestore();
});
