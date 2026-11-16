import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { capacityResultSchema } from '../capacity/capacity-schema.js';
import { bodyStateSchema } from '../publication/github-body.js';
import { requireCliOptions, type CliContext } from '../cli/cli-input.js';
import { htmlTable, htmlSha, htmlTime } from '../output/html.js';
import { htmlTabs } from '../output/html-tabs.js';
import { findingsHtml } from '../board/render-html-board.js';
import { projectCapacityHtml } from '../capacity/render-html-capacity-projects.js';

const task = z.looseObject({ issue: z.number().int().positive(), delivery: bodyStateSchema.shape.delivery,
  pull: z.unknown().optional(), ci: z.looseObject({ status: z.string().optional() }).nullish() });
const reportSchema = z.object({ day: z.iso.date(), tasks: z.array(task).optional(), board: z.looseObject({ tasks: z.array(z.looseObject({ issue: z.number(), pr: z.looseObject({ number: z.number(), head: z.string().optional() }).nullable(), readiness: z.looseObject({ readiness: z.string().optional() }).nullish() })).optional(), findings: z.array(z.looseObject({ number: z.number(), rows: z.array(z.looseObject({ state: z.string().optional() })) })).optional() }).optional(), capacity: capacityResultSchema.optional() });
export type OwnerReport = z.infer<typeof reportSchema>;

/** Saved CLI facts only: no GitHub, provider, clock or scheduler observation. */
export function showOwnerReport(context: CliContext) {
  const values = requireCliOptions(context, ['input-file'], ['config', 'project', 'input-file', 'format'], 'owner-report requires --input-file snapshot.json and accepts config, project and format only');
  const report = reportSchema.parse(JSON.parse(readFileSync(values['input-file'], 'utf8')));
  context.output(report, () => JSON.stringify(report, null, 2) + '\n');
}

function reportBoard(report: OwnerReport): string {
  const board = report.board;
  const repository = typeof board?.repository === 'string' ? board.repository : undefined;
  return board?.tasks ? htmlTable(['Issue', 'PR', 'Revision', 'Readiness'], board.tasks.map(task => [task.issue,
    task.pr ? `#${task.pr.number}` : 'no PR yet', htmlSha(task.pr?.head, repository), task.readiness?.readiness ?? 'not observed']))
    : '<p>Board tasks not supplied.</p>';
}

export function ownerReportHtml(report: OwnerReport, policies: Parameters<typeof projectCapacityHtml>[1], now: number): string {
  const deliveries = report.tasks?.filter(task => task.delivery?.at.startsWith(report.day)).sort((a, b) => a.delivery!.at.localeCompare(b.delivery!.at));
  const repository = typeof report.board?.repository === 'string' ? report.board.repository : undefined;
  const timeline = deliveries ? htmlTable(['Delivered', 'Issue', 'PR', 'Revision'], deliveries.map(task => [htmlTime(task.delivery!.at, now), task.issue, task.delivery!.pr, htmlSha(task.delivery!.sha, repository)])) : '<p>Delivery receipts not supplied.</p>';
  const ci = report.tasks ? htmlTable(['Issue', 'Observed CI'], report.tasks.map(task => [task.issue, task.ci?.status ?? 'not observed'])) : '<p>CI observations not supplied.</p>';
  return htmlTabs([
    { title: 'Summary', content: `<h2>Recorded deliveries · ${report.day}</h2>${timeline}<p>Supplied receipts only.</p><h2>CI queue</h2>${ci}` },
    { title: 'Board', content: reportBoard(report) },
    { title: 'Capacity', content: report.capacity ? projectCapacityHtml(report.capacity, policies, now) : '<p>Capacity snapshot not supplied.</p>' },
    { title: 'Findings', content: report.board?.findings ? findingsHtml({ findings: report.board.findings }) : '<p>Finding rows not supplied.</p>' },
  ]);
}
