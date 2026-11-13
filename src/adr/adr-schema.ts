import { z } from 'zod';

export const adrIdentifier = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
const text = z.string().trim().min(1);
export const adrSchema = z.strictObject({
  id: adrIdentifier,
  title: text,
  status: z.enum(['accepted', 'superseded', 'deprecated']),
  date: z.iso.date(),
  tags: z.array(text).min(1),
  decided_by: text,
  issues: z.array(z.url().regex(/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/\d+$/)).min(1),
  supersedes: z.array(adrIdentifier),
  superseded_by: adrIdentifier.nullable(),
});
export type Adr = z.infer<typeof adrSchema>;
