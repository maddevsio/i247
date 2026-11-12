import { migrationRequest } from './metadata-command-input.js';
import * as migrations from './metadata-plan.js';
import * as inventory from './metadata-source.js';
import * as journal from './metadata-journal.js';
import { VerbRefusal } from './verb-refusal.js';

/** Explicit, administrator-approved cutover command; dry run is the default. */
export function runMetadataMigration(values: Record<string, string | boolean | undefined>, positionals: string[], write: (text: string) => void) {
  const request = migrationRequest(values, positionals);
  const { readiness, configDigest, path, session } = request;
  if (request.applying) {
    const manifest = journal.loadMigrationPlan(path, request.digest);
    if (manifest.repository !== readiness.repository || manifest.configDigest !== configDigest) throw new VerbRefusal('Migration repository/config changed since dry run');
    const result = journal.executeMigration(path + (request.rollback ? '.rollback' : '.apply'), manifest, session, request.rollback);
    write(JSON.stringify({ ...result, next: 'Inspect native metadata and reconcile affected requirements before resuming factory writers.' }) + '\n');
    return;
  }
  const manifest = migrations.planMigration(readiness.repository, request.revision, configDigest, inventory.migrationSources(readiness.repository), request.options);
  const planDigest = journal.saveMigrationPlan(path, manifest);
  write(JSON.stringify({ dryRun: true, digest: planDigest, plan: path, issues: manifest.items.length, operations: manifest.operations.length,
    cleanup: manifest.items.filter(item => item.beforeBody !== item.afterBody || item.removeLabels.length > 0).map(item => item.number), next: 'Coordinator reviews this plan and digest; apply only after delivery and explicit approval.' }) + '\n');
}
