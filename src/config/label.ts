import { z } from 'zod';

/** Labels describe workflow or categories; native task properties have one source. */
export const labelSchema = z.string().trim().min(1).max(50).regex(/^[^,\r\n]+$/)
  .refine(name => !/^(?:(?:priority|type|kind|parent|dependencies)(?::.*)?|blocked)$/i.test(name),
    'Label duplicates native GitHub task metadata; use native fields');
