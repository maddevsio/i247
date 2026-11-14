import { displayTerminology } from './text.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { projectBoard } from '../board/board.js';
import type inventory from '../github/github-inventory.json';
import { ownerReportHtml, type OwnerReport } from '../bootstrap/owner-report.js';
import { capacityHtml } from './html-capacity.js';
import { boardHtml, findingsHtml } from './html-board.js';
import { inventoryHtml } from './html-inventory.js';
import { htmlDocument, writeHtml } from './html.js';

export function htmlOutput(command: string, result: unknown): string {
  let content: string;
  if (command === 'capacity') content = capacityHtml(result as CapacitySnapshot);
  else if (command === 'board') content = boardHtml(result as ReturnType<typeof projectBoard>) + findingsHtml(result as ReturnType<typeof projectBoard>);
  else if (command === 'github-inventory') content = inventoryHtml(result as typeof inventory);
  else content = ownerReportHtml(result as OwnerReport);
  return writeHtml(htmlDocument(displayTerminology(content)));
}
