import { text } from './text.js';

/** Creation output keeps the reviewable dry-run body intact and the live receipt compact. */
export function renderTaskNew(result: { repository: string; dryRun?: boolean; native?: unknown; title?: string; labels?: string[]; body?: string; label?: string; issue?: { number: number; html_url: string } }): string {
  if (result.dryRun) return text('task-new validated (dry run)', { repository: result.repository, title: result.title, labels: result.labels, native: result.native === undefined ? undefined : JSON.stringify(result.native) }, 'Inspect the body below; run without DRY_RUN=1 to create the issue.') + `\n${result.body}`;
  return text('task-new created', { repository: result.repository, issue: result.issue!.number, url: result.issue!.html_url, label: result.label }, 'Read task-status for the created issue before assigning work.');
}
