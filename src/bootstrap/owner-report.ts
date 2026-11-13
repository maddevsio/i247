import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { capacityResultSchema } from '../capacity/capacity-schema.js';
import { bodyStateSchema } from '../github/github-body.js';
import { requireCliOptions, type CliContext } from '../cli/cli-input.js';
import { htmlFacts, htmlTable } from '../output/html.js';
import inventory from '../github/github-inventory.json' with { type: 'json' };
import { inventoryHtml } from '../output/html-inventory.js';
import { capacityHtml } from '../output/html-capacity.js';

const task = z.looseObject({ issue: z.number().int().positive(), delivery: bodyStateSchema.shape.delivery,
  pull: z.unknown().optional(), ci: z.looseObject({ status: z.string().optional() }).nullish() });
const reportSchema = z.object({ day: z.iso.date(), tasks: z.array(task).optional(), board: z.looseObject({ tasks: z.array(z.looseObject({ issue: z.number(), pr: z.looseObject({ number: z.number(), head: z.string().optional() }).nullable(), readiness: z.looseObject({ readiness: z.string().optional() }).nullish() })).optional(), findings: z.array(z.looseObject({ number: z.number(), rows: z.array(z.looseObject({ state: z.string().optional() })) })).optional() }).optional(), capacity: capacityResultSchema.optional() });
export type OwnerReport = z.infer<typeof reportSchema>;

/** Saved CLI facts only: no GitHub, provider, clock or scheduler observation. */
export function showOwnerReport(context: CliContext) {
  const values = requireCliOptions(context, ['input-file'], ['config', 'input-file', 'format'], 'owner-report requires --input-file snapshot.json and accepts config and format only');
  const report = reportSchema.parse(JSON.parse(readFileSync(values['input-file'], 'utf8')));
  context.output(report, () => JSON.stringify(report, null, 2) + '\n');
}

function reportBoard(report: OwnerReport): string {
  const board = report.board;
  const pulls = board?.tasks?.filter(task => task.pr);
  return `<section><h2>Open PR states</h2>${pulls ? htmlTable(['Issue', 'PR', 'Readiness'], pulls.map(task => [task.issue, `#${task.pr!.number} @ ${task.pr!.head ?? 'unavailable'}`, task.readiness?.readiness ?? 'unavailable'])) : '<p>Unavailable: board tasks were not supplied.</p>'}</section>
<section><h2>Open finding rows</h2>${board?.findings ? board.findings.map(finding => `<h2>#${finding.number}</h2>${htmlFacts(finding.rows.filter(row => row.state !== 'closed'))}`).join('') : '<p>Unavailable: board finding rows were not supplied.</p>'}</section>`;
}

export function ownerReportHtml(report: OwnerReport): string {
  const deliveries = report.tasks?.filter(task => task.delivery?.at.startsWith(report.day)).sort((a, b) => a.delivery!.at.localeCompare(b.delivery!.at));
  const timeline = deliveries ? htmlTable(['UTC time', 'Issue', 'PR', 'Delivered revision'], deliveries.map(task => [task.delivery!.at, task.issue, task.delivery!.pr, task.delivery!.sha])) : '<p>Unavailable: delivered task-status snapshots were not supplied.</p>';
  return `<section><h2>Recorded deliveries · ${report.day}</h2>${timeline}<p>Timeline covers supplied receipts only; a closed issue alone is not delivery evidence.</p></section>
<section><h2>CI queue snapshot</h2>${report.tasks ? htmlTable(['Issue', 'Observed CI'], report.tasks.map(task => [task.issue, task.ci?.status ?? 'unavailable'])) : htmlFacts('unavailable')}</section>
${reportBoard(report)}
${report.capacity ? capacityHtml(report.capacity) : '<section><h2>Quota snapshot</h2><p>Unavailable: capacity snapshot was not supplied.</p></section>'}<details><summary>GitHub request inventory</summary>${inventoryHtml(inventory)}</details>`;
}
