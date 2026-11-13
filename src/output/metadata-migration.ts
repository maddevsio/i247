import { text } from './text.js';

type MigrationOutput = { next: string; digest: string; dryRun?: boolean; mode?: 'apply' | 'rollback'; plan?: string; issues?: number; operations?: number; completed?: number; cleanup?: number[] };

export function renderMetadataMigration(result: MigrationOutput) {
  return text(`metadata-migrate ${result.dryRun ? 'dry run' : result.mode}`, {
    plan: result.plan, digest: result.digest, issues: result.issues, operations: result.operations, completed: result.completed,
    cleanup: result.cleanup?.length ? result.cleanup.map(number => '#' + number).join(', ') : undefined,
  }, result.next);
}
