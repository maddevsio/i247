import { z } from 'zod';
import { registerCommand } from '../registration.js';

registerCommand({
  name: 'observe-orchestration', order: 38, inputs: '[--thread id]', permission: null,
  fields: { thread: z.string().regex(/\S/).optional().describe('Read the actual queue of this T3 thread. Omit to observe schedules.') },
  description: 'Observe local T3 schedules or a thread queue through Orchestrator V2',
  load: async () => (await import('../../runtime/t3-observe-cli.js')).runT3Observe,
});
