import { quotaSelectors } from '../capacity/source-selection.js';
import { z } from 'zod';

const standardFormat = z.enum(['text', 'json', 'brief', 'markdown']).optional();
const referenceOptions = {
  command: z.literal('reference'),
  format: z.enum(['text', 'brief', 'md', 'markdown']).optional(),
};
const checkOptions = { ...quotaSelectors, command: z.literal('check'), bindings: z.boolean().optional(), format: standardFormat };
const show = { command: z.literal('show') };
const status = { command: z.literal('status') };
const set = { command: z.literal('set') };
const apply = { command: z.literal('apply') };
const unset = { command: z.literal('unset') };
const labels = { command: z.literal('labels') };
const deliveryTarget = { command: z.literal('delivery-target'), format: standardFormat };

export function configCommandOptions(base: z.ZodObject) {
  const standard = base.omit({ bindings: true, ade: true, native: true }).extend({ format: standardFormat });
  const selectedConfig = base.pick({ config: true, quiet: true });
  return [
    standard.extend(show),
    standard.extend(status),
    standard.extend(set),
    standard.extend(apply),
    standard.extend(unset),
    standard.extend(labels),
    selectedConfig.extend(referenceOptions),
    selectedConfig.extend(checkOptions),
    selectedConfig.extend(deliveryTarget),
  ] as const;
}
