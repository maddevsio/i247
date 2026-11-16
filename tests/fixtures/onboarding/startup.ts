import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { parseConfig } from '../../../src/config/config.js';
import { temporaryDirectory } from '../temp-directory.js';

export function startupFixture() {
  const directory = temporaryDirectory('startup-');
  const input = {
    version: 1,
    projects: { target: { root: '.', context: {}, githubReadiness: { repository: 'team/target', bodyWriter: 'writer', requiredChecks: ['check'] } } },
    profiles: { worker: { provider: 'codex', model: 'configured', effort: 'high' } },
    roles: { dispatcher: { profile: 'worker', permissions: ['github.update'] } },
    topology: { coordinator: 'dispatcher' },
  };
  const path = join(directory.path, 'i247.yaml');
  writeFileSync(path, stringify(input));
  return { ...directory, path, root: directory.path, config: parseConfig(input, directory.path) };
}

export function withStartupFixture(action: (fixture: ReturnType<typeof startupFixture>) => void) {
  const fixture = startupFixture();
  try { action(fixture); }
  finally { fixture.remove(); }
}
