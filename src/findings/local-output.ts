import { z } from 'zod';
import { localFindingSchema, localObservationSchema } from './local-records.js';

/** The declared result distinguishes unavailable inventory from observed zero counts. */
export const localFindingOutputSchema = z.union([
  localFindingSchema.loose(), localObservationSchema,
  z.looseObject({ status: z.literal('unknown'), reason: z.string(), counts: z.null(), items: z.array(z.never()), observations: z.array(z.never()) }),
  z.looseObject({ status: z.literal('observed'), reason: z.null(),
    items: z.array(localFindingSchema.loose()), observations: z.array(localObservationSchema),
    counts: z.strictObject({ total: z.int().nonnegative(), unresolved: z.int().nonnegative(),
      repeated: z.int().nonnegative(), stale: z.int().nonnegative(),
      recentObservations: z.int().nonnegative(), unknownObservationTimes: z.int().nonnegative() }),
  }),
]);
