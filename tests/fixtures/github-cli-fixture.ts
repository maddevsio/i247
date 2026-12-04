import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, onTestFinished, vi } from 'vitest';
import { stringify } from 'yaml';
import { configuration } from './configuration.js';
import { githubFixture } from './github-fixture.js';
import { temporaryDirectory } from './temp-directory.js';

export function useGithubCliFixture() {
  const githubCliState = {} as { f: ReturnType<typeof githubFixture>; dir: string };

  beforeEach(() => {
    const temp = temporaryDirectory('github-cli-');
    onTestFinished(temp.remove);
    githubCliState.dir = temp.path;
    githubCliState.f = githubFixture('test-spy');
    const { root, state, context } = githubCliState.f.config;
    writeFileSync(join(temp.path, 'config.yaml'), stringify({ ...configuration(), root, state, context }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const startup = () => ['--config', join(githubCliState.dir, 'config.yaml'), '--role', 'implementer', '--session', 'builder'];
  function request(value: unknown) {
    const path = join(githubCliState.dir, 'request.json');
    writeFileSync(path, JSON.stringify(value));
    return path;
  }
  return { githubCliState, request, startup };
}
