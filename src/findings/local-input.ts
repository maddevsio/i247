import { z } from 'zod';
import { localFindingSchema, localObservationSchema } from './local-records.js';

const hours = z.string().regex(/^(0|[1-9]\d*)(\.\d+)?$/).refine(value => Number.isFinite(Number(value)), 'Hours must be finite').optional();

/** Entry-owned overrides expose the same choices through flags, JSON, help and schema. */
export const localFindingFields = {
  operation: z.enum(['list', 'show', 'create', 'update', 'observe', 'occurrence', 'status']).optional(),
  entity: z.enum(['finding', 'observation']).optional(),
  id: localFindingSchema.shape.id.optional(),
  status: localFindingSchema.shape.status.optional(),
  classification: localObservationSchema.shape.classification.optional(),
  'observed-at': z.iso.datetime().optional(),
  'min-age-hours': hours,
  'stale-hours': hours,
  'recent-hours': hours,
};
