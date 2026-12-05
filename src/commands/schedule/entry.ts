import { z } from 'zod';
import { registerCommand } from '../registration.js';

registerCommand({
  name: 'schedule', order: 38, inputs: '<command> [--id schedule-id] [--dry-run] [--force] [--diagnostics] [--override key=value,...] [--send-owner-now] [--tick-seconds seconds] [--role id --session actual-thread --input-file receipt.json]', installation: true, permission: null,
  fields: { command: z.enum(['run', 'loop', 'status', 'bind', 'apply']), 'tick-seconds': z.string().regex(/^[1-9][0-9]{0,5}$/).optional().describe('Loop tick in whole seconds (1–999999); default 60.'),
    id: z.string().min(1).optional().describe('Schedule ID for apply or a focused dry-run.'),
    force: z.boolean().optional().describe('Bypass due time for a focused dry-run.'),
    diagnostics: z.boolean().optional().describe('Show collection diagnostics for a focused dry-run.'),
    override: z.string().min(1).optional().describe('Temporary comma-separated timing overrides for a focused dry-run.'),
    'send-owner-now': z.boolean().optional().describe('schedule run: send the configured owner-only interval digest immediately, even if unchanged, using its normal receipt.'),
    'input-file': z.string().min(1).optional().describe('schedule bind: actual observed backend receipt JSON, with installation identity and source provenance; never a desired declaration.'),
  },
  description: 'Inspect desired/observed schedules and manual backend plans, bind actual receipts, explicitly apply a T3 schedule, or run the existing sensor scheduler',
  load: async () => {
    const owner = await import('../../schedules/schedule-cli.js');
    return owner.runScheduleCli;
  },
});
