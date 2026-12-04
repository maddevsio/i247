import type { CliContext } from '../cli/cli-input.js';
import { loadConfig } from '../config/config-file.js';
import { migrateIssueRecords } from '../publication/github-issue-record-migration.js';

export function runTaskRecords({ values, write }: CliContext) {
  const config = loadConfig(String(values.config));
  const actor = { role: String(values.role), sessionId: String(values.session) };
  const result = migrateIssueRecords(config, actor, Number(values.issue), values.rollback ? 'body' : 'comments');
  write(values.format === 'json' ? JSON.stringify(result) + '\n' : `Issue #${result.issue} uses ${result.mode} storage\n`);
}
