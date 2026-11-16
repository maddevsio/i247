import { z } from 'zod';

const deliveryBatchMaxSchema = z.number().int().positive().safe().default(3).describe('Maximum decided PRs per candidate CI; 1 retains serial delivery.');

export const deliveryBatchSchema = z.strictObject({ max: deliveryBatchMaxSchema });
export const operationalDeliveryBatchSchema = z.strictObject({ max: deliveryBatchMaxSchema.meta({ operational: true }) });

export const deliveryStrategySchema = z.enum(['serial', 'batch'])
  .describe('Explicit delivery composition: serial delivers one decided PR per candidate CI; batch groups up to batch.max. Omitted preserves legacy max-based behavior.');
export const operationalDeliveryStrategySchema = deliveryStrategySchema.meta({ operational: true });

export const deliveryFreshnessSchema = z.enum(['merge-result', 'head-contains-base']).default('merge-result');

export type DeliveryStrategy = z.infer<typeof deliveryStrategySchema>;

/** Resolve configured intent into the strategy and cap used by existing delivery guards. */
export function deliveryExecution(delivery?: { strategy?: DeliveryStrategy; batch?: { max?: number } }) {
  const configuredMax = delivery?.batch?.max ?? deliveryBatchSchema.parse({}).max;
  const batchMax = delivery?.strategy === 'serial' ? 1 : configuredMax;
  return { strategy: (batchMax > 1 ? 'batch' : 'serial') as DeliveryStrategy, batchMax, configuredMax };
}
