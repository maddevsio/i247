import { workflowDatabasePath } from '../../../src/config/state/workflow-migrations.js';
import { resumeOwnerStop } from '../../../src/state/resume.js';
import { coreStore } from '../../../src/config/state/core-store.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDocument, stringify } from 'yaml';
import { parseConfig } from '../../../src/config/config.js';
import { temporaryDirectory } from '../temp-directory.js';

export function startupFixture(initialized = true) {
  const directory = temporaryDirectory('startup-');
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
  if (initialized) { coreStore(config).initialize(); resumeOwnerStop(config, 'owner-resume:target', 'Explicit fixture OWNER approval'); }
  return { ...directory, remove: () => { directory.remove(); state.remove(); }, path, root: directory.path, config };
}

export function declarativeStartupYaml(config: ReturnType<typeof startupFixture>['config'],
  management?: { environmentId: string; ref: string; project: string; taskBase?: string }) {
  const yaml = parseDocument(readFileSync(new URL('../../../i247.bootstrap.yaml', import.meta.url), 'utf8'));
  yaml.set('id', config.id);
  yaml.set('state', config.state);
  yaml.set('context', {});
  if (management) {
    const { environmentId, ref, project, taskBase } = management;
    yaml.set('t3', { environmentId, management: { ref, params: { project, ...(taskBase && { taskBase }) } } });
  }
  return yaml;
}

export async function withStartupFixture(action: (fixture: ReturnType<typeof startupFixture>) => Promise<void>) {
  const fixture = startupFixture();
  try { await action(fixture); }
  finally { fixture.remove(); }
}

export function configureManagementCycle(config: ReturnType<typeof startupFixture>['config'], path: string) {
  config.githubReadiness!.testFixture = true;
  config.t3 = { environmentId: 'fixture', management: {
    ref: 'i247-management', params: { project: 'fixture' }, intervals: { supervisorWaitMs: 1000, coordinatorWaitMs: 2000 },
  } };
  config.roles.dispatcher.permissions.push('task.assign');
  config.roles.observer = { ...config.roles.dispatcher, permissions: ['supervision.read'] };
  config.topology = { ...config.topology,
    actors: { ...config.topology.actors, observer: config.topology.actors.dispatcher }, entrypoint: 'observer',
  };
  writeFileSync(path, stringify(config));
}

export function startupProbe(defaultBranch: string) {
  return (command: string, args: string[]): string => {
    if (command === 'node') return 'v22.13.0';
    if (args[0] === 'workflow' && args[1] === 'list') return '[]';
    if (args.includes('defaultBranchRef')) return JSON.stringify({ defaultBranchRef: { name: defaultBranch } });
    return 'available';
  };
}

export function recordConcurrentStop(config: ReturnType<typeof startupFixture>['config']) {
  const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
  try { database.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)'); }
  finally { database.close(); }
}
