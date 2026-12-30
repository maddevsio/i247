import { vi } from 'vitest';
import { githubExec } from '../../../src/github/process.js';

vi.mock('../../../src/github/process.js', async original => ({
  ...await original<typeof import('../../../src/github/process.js')>(),
  githubExec: vi.fn(),
}));

export function mockRepositoryEvidence() {
  vi.mocked(githubExec).mockImplementation((_command, args) => {
    if (args.includes('graphql')) return JSON.stringify({ data: { repository: {
      defaultBranchRef: { name: 'main', target: { oid: 'a'.repeat(40) } }, fallback: null,
    } } });
    if (args.some(arg => arg.startsWith('repos/team/target/labels?'))) return '[]';
    throw new Error(`Unexpected GitHub call: ${args.join(' ')}`);
  });
}
