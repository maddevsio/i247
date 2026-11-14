import { z } from 'zod';
import { defaultMetadataBudgetBytes, maximumMetadataBudgetBytes } from '../github/body-budget.js';

/** Keep the optional config field's validation and documented fallback with its budget owner. */
export const metadataBudgetSchema = z.number().int().positive().max(maximumMetadataBudgetBytes).optional()
  .meta({ default: defaultMetadataBudgetBytes }).describe('Managed issue metadata byte budget.');
