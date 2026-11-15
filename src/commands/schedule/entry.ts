import { z } from 'zod';
import { registerCommand } from '../registration.js';

registerCommand({
  name: 'schedule', order: 38, inputs: '<command> --project id [--dry-run] [--tick-seconds seconds]', permission: null,
  fields: { command: z.enum(['run', 'loop']), 'tick-seconds': z.string().regex(/^[1-9][0-9]{0,5}$/).optional().describe('Loop tick in whole seconds (1–999999); default 60.') },
  description: 'Run one sensor delivery pass or keep a foreground scheduler running',
  load: async () => {
    const owner = await import('../../schedules/schedule-cli.js');
    return owner.runScheduleCli;
  },
});
