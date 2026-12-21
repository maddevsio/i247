import { resumeOwnerStop } from '../../../src/state/resume.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { vi } from 'vitest';
import { stringify } from 'yaml';
import { parseConfig } from '../../../src/config/config.js';
import { temporaryDirectory } from '../temp-directory.js';

export function prepareOnboardingGit(root: string) {
  execFileSync('git', ['init', '--quiet', root]);
  writeFileSync(join(root, '.gitignore'), '/.state/\n/.i247/\n/.i247.snapshot/\n/.i247.recovery-original/\n');
}

export function startupFixture(initialized = true) {
  const directory = temporaryDirectory('startup-');
  prepareOnboardingGit(directory.path);
  const state = temporaryDirectory('startup-state-');
  const input = {
    version: 1, state: { directory: state.path },
     ...{ root: '.', context: {}, githubReadiness: { repository: 'team/target', bodyWriter: 'writer', requiredChecks: ['check'] } },
    profiles: { worker: { provider: 'codex', model: 'configured', effort: 'high' } },
    roles: { dispatcher: { profile: 'worker', permissions: ['github.update'] } },
    topology: { actors: { dispatcher: { placement: 'standalone' } }, entrypoint: 'dispatcher' }
  , id: "target"};
  const path = join(directory.path, 'i247.yaml');
  writeFileSync(path, stringify(input));
  const config = parseConfig(input, directory.path);
  if (initialized) {
    const store = coreStore(config);
    store.initialize();
    store.update((state, save) => {
      delete state!.ownerProfiles;
      save(state!);
    });
    resumeOwnerStop(config, 'owner-resume:target', 'Explicit fixture OWNER approval');
  }
  return { ...directory, remove: () => { directory.remove(); state.remove(); }, path, root: directory.path, config };
}

export async function withStartupFixture(action: (fixture: ReturnType<typeof startupFixture>) => Promise<void>) {
  const fixture = startupFixture();
  try { await action(fixture); }
  finally { fixture.remove(); }
}

export function startupProbe(defaultBranch: string) {
  return (command: string, args: string[]): string => {
    if (command === 'i247') return JSON.stringify({ sha: 'a'.repeat(40) });
    if (command === 'node') return 'v22.13.0';
    if (args.includes('defaultBranchRef')) return JSON.stringify({ defaultBranchRef: { name: defaultBranch } });
    return 'available';
  };
}

export function installOrcaFixture(root: string) {
  const exe = join(root, 'orca-ide');
  writeFileSync(exe, '', { mode: 0o700 });
  vi.stubEnv('ORCA_CLI_COMMAND', exe);
  return exe;
}
