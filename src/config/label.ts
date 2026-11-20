import { z } from 'zod';

/** Labels describe workflow or categories; native task properties have one source. */
const githubLabelLength = 50;

export const labelSchema = z.string().trim().min(1).max(githubLabelLength).regex(/^[^,\r\n]+$/)
  .refine(name => !/^(?:(?:priority|type|kind|parent|dependencies)(?::.*)?|blocked)$/i.test(name),
    'Label duplicates native GitHub task metadata; use native fields');
