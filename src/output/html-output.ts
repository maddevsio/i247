import { displayTerminology } from './text.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { ownerReportHtml, type OwnerReport } from '../bootstrap/owner-report.js';
import { projectCapacityHtml } from './html-capacity-projects.js';
import { boardHtml, findingsHtml } from './html-board.js';
import { inventoryHtml } from './html-inventory.js';
import { htmlTabs } from './html-tabs.js';
import { htmlPolicies } from './html-policy.js';
import * as html from './html.js';

export function htmlOutput(command: string, result: unknown, options: { config?: string; project?: string; now?: number } = {}): string {
  const now = options.now ?? Date.now();
  const policies = htmlPolicies(options.config, options.project);
  let content: string;
  if (command === 'capacity') content = projectCapacityHtml(result as CapacitySnapshot, policies, now);
  else if (command === 'board') {
    const board = result as Parameters<typeof boardHtml>[0];
    content = htmlTabs([{ title: 'Summary', content: boardHtml(board, true) },
      { title: 'Tasks', content: boardHtml(board) }, { title: 'Findings', content: findingsHtml(board) }]);
  }
  else if (command === 'github-inventory') content = inventoryHtml(result as Parameters<typeof inventoryHtml>[0]);
  else content = ownerReportHtml(result as OwnerReport, policies, now);
  const title = { capacity: 'Capacity', board: 'Board', 'github-inventory': 'GitHub request inventory', 'owner-report': 'Owner report' }[command]!;
  return html.writeHtml(html.htmlDocument(`<header><h1>${html.escapeHtml(title)}</h1><p>Snapshot ${html.htmlTime(new Date(now).toISOString(), now)}</p></header>${displayTerminology(content)}`));
}
