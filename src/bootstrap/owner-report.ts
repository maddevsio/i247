import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { capacityResultSchema } from '../capacity/capacity-schema.js';
import { bodyStateSchema } from '../publication/github-body.js';
import { requireCliOptions, type CliContext } from '../cli/cli-input.js';
import { localFindingSchema } from '../findings/local-records.js';

const task = z.looseObject({ issue: z.number().int().positive(), delivery: bodyStateSchema.shape.delivery,
  pull: z.unknown().optional(), ci: z.looseObject({ status: z.string().optional() }).nullish() });
const savedFinding = z.union([localFindingSchema.loose(), z.looseObject({ number: z.number(), rows: z.array(z.looseObject({ state: z.string().optional() })) })]);
const reportSchema = z.object({ day: z.iso.date(), tasks: z.array(task).optional(), board: z.looseObject({ tasks: z.array(z.looseObject({ issue: z.number(), pr: z.looseObject({ number: z.number(), head: z.string().optional() }).nullable(), readiness: z.looseObject({ readiness: z.string().optional() }).nullish() })).optional(), findings: z.array(savedFinding).optional() }).optional(), capacity: capacityResultSchema.optional() });

/** Saved CLI facts only: no GitHub, provider, clock or scheduler observation. */
export function showOwnerReport(context: CliContext) {
  const values = requireCliOptions(context, ['input-file'], ['config', 'project', 'input-file', 'format'], 'owner-report requires --input-file snapshot.json and accepts config, project and format only');
  const report = reportSchema.parse(JSON.parse(readFileSync(values['input-file'], 'utf8')));
  context.output(report, () => JSON.stringify(report, null, 2) + '\n');
}
