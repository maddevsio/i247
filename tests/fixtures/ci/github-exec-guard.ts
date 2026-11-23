import { onTestFinished, vi } from 'vitest';
import * as transport from '../../../src/github/github-process.js';

export function blockGithubExec() {
  const blocked = vi.spyOn(transport, 'githubExec').mockImplementation(() => {
    throw new Error('Unexpected GitHub access');
  });
  onTestFinished(() => blocked.mockRestore());
  return blocked;
}
