import { z } from 'zod';

/** Approval digest is mandatory only for the two mutually exclusive write modes. */
export function migrationCommandSchema(base: z.ZodObject) {
  const inactive = z.literal(false).optional();
  const digest = base.shape.digest!.nonoptional();
  return z.union([
    base.extend({ apply: inactive, rollback: inactive }),
    base.extend({ apply: z.literal(true), rollback: inactive, digest }),
    base.extend({ apply: inactive, rollback: z.literal(true), digest }),
  ]);
}
