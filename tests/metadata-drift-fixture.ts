import { vi } from 'vitest';
import { nativeGithubFixture } from './native-github-fixture.js';
import { nativePage, nativeProcess, nativeRate, setNativePriority } from './native-fixture.js';
import { temporaryDirectory } from './temp-directory.js';
import { planMigration } from '../src/metadata-plan.js';
import { executeMigration } from '../src/metadata-journal.js';

export function migrationDriftCase(run: (scenario: ReturnType<typeof driftScenario>) => void) {
  const scenario = driftScenario();
  try { run(scenario); } finally { scenario.temp.remove(); }
}

function driftScenario() {
  const temp = temporaryDirectory('metadata-noop-drift-');
  const server = nativeGithubFixture('org/repo');
  const [root, parent, prerequisite, dependent, extra] = [1, 2, 3, 4, 5].map(server.add);
  setNativePriority(root, 'High'); root.parent = parent;
  root.blockedBy.nodes = [prerequisite]; prerequisite.blocking.nodes = [root];
  root.blocking.nodes = [dependent]; dependent.blockedBy.nodes = [root];
  const body = '| Field | Value |\n| --- | --- |\n| Parent | #2 |\n| Depends on | #3 |\n| Blocks | #4 |\n\nTask.';
  const source = { id: root.id, number: 1, body, state: 'OPEN' as const, updatedAt: '2026-11-13T00:00:00Z', labels: { nodes: [{ id: 'old-high', name: 'priority:high' }], pageInfo: nativePage } };
  const afterMutation = vi.fn<(cleanup: boolean) => void>();
  const process = nativeProcess((query, variables) => {
    if (query.includes('NativePeerScope')) return server.respond(query, variables);
    if (query.includes('node(id:')) return { node: { ...source, repository: { nameWithOwner: 'org/repo' } }, rateLimit: nativeRate };
    if (query.startsWith('mutation') && Object.hasOwn(variables, 'body')) {
      source.body = variables.body;
      source.labels.nodes = query.includes('old-high') ? [{ id: 'old-high', name: 'priority:high' }] : [];
      afterMutation(true); return { change: { clientMutationId: null } };
    }
    const response = server.respond(query, variables);
    if (query.startsWith('mutation')) afterMutation(false);
    return response;
  });
  const plan = () => planMigration('org/repo', 'a'.repeat(40), 'config', [source], { high: 'High', low: 'Low' });
  const execute = (manifest: ReturnType<typeof plan>, rollback = false) => executeMigration(`${temp.path}/${rollback ? 'rollback' : 'apply'}`, manifest, { role: 'coordinator', sessionId: 'review' }, rollback);
  return { temp, root, parent, prerequisite, dependent, extra, source, body, plan, execute, process, afterMutation };
}
