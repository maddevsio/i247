import { renderMetadataMigration } from './output/metadata-migration.js';
import { readNativeIssues } from './native-read.js';
import { requireCatalogPlan } from './native-plan.js';
import { nativeCatalog } from './native-catalog.js';
import { digest } from './github-requirements.js';
import { migrationRequest } from './metadata-command-input.js';
import * as migrations from './metadata-plan.js';
import * as inventory from './metadata-source.js';
import * as journal from './metadata-journal.js';
import { saveNativePlan, loadNativePlan } from './native-plan-store.js';
import { VerbRefusal } from './verb-refusal.js';

/** Explicit, administrator-approved cutover command; dry run is the default. */
export function runMetadataMigration(values: Record<string, string | boolean | undefined>, positionals: string[], write: (text: string) => void) {
  const request = migrationRequest(values, positionals);
  const { readiness, configDigest, path, session } = request;
  if (request.applying) {
    const manifest = loadNativePlan(path, request.digest, migrations.migrationManifest);
    if (manifest.repository !== readiness.repository || manifest.configDigest !== configDigest) throw new VerbRefusal('Migration repository/config changed since dry run');
    const catalog = nativeCatalog(readiness.repository);
    if (manifest.catalogDigest !== digest(catalog)) throw new VerbRefusal('Native field/type definitions changed since dry run; review a new plan');
    const operations = request.rollback ? manifest.operations.map(operation => ({ ...operation, from: operation.to, to: operation.from })) : manifest.operations;
    requireCatalogPlan(operations, catalog);
    const result = journal.executeMigration(path + (request.rollback ? '.rollback' : '.apply'), manifest, { role: String(values.role), sessionId: session }, request.rollback);
    report(values.format, write, { ...result, next: 'Inspect native metadata and reconcile affected requirements before resuming factory writers.' });
    return;
  }
  const manifest = migrations.planMigration(readiness.repository, request.revision, configDigest, inventory.migrationSources(readiness.repository), request.options, readNativeIssues(readiness.repository, true));
  const planDigest = saveNativePlan(path, manifest, migrations.migrationManifest);
  report(values.format, write, { dryRun: true, digest: planDigest, plan: path, issues: manifest.items.length, operations: manifest.operations.length,
    cleanup: manifest.items.filter(item => item.beforeBody !== item.afterBody || item.removeLabels.length > 0).map(item => item.number), next: 'Coordinator reviews this plan and digest; apply only after delivery and explicit approval.' });
}

function report(format: string | boolean | undefined, write: (text: string) => void, result: Parameters<typeof renderMetadataMigration>[0]) {
  write(format === 'json' ? JSON.stringify(result) + '\n' : renderMetadataMigration(result));
}
