import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';

export const quotaSelectors = {
  ade: z.enum(['orca', 't3']).optional(),
  native: z.boolean().optional(),
};

export type QuotaSelectors = { ade?: 'orca' | 't3'; native?: boolean };
export type CapacityOptions = QuotaSelectors & { refresh?: boolean; instanceId?: string };

export function validateCapacityOptions(options: CapacityOptions) {
  if (options.ade && options.native) throw new VerbRefusal('--ade and --native are mutually exclusive');
  if (options.instanceId && !options.refresh) throw new VerbRefusal('--instance-id requires --refresh');
  if (options.instanceId && (options.native || options.ade === 'orca')) {
    throw new VerbRefusal('--instance-id requires T3 quota refresh');
  }
}
