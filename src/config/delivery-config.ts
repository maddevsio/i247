import { z } from 'zod';

export const deliveryBatchSchema = z.strictObject({
  max: z.number().int().positive().safe().default(3).describe('Maximum decided PRs per candidate CI; 1 retains serial delivery.'),
});
