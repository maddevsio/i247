import { z } from 'zod';

const envReference = z.string().regex(/^env:[A-Za-z_][A-Za-z0-9_]*$/);
const id = z.union([z.int().positive(), envReference]);

export const githubIdentitySchema = z.strictObject({
  bot: z.strictObject({
    appId: id,
    installationId: id,
    privateKeyRef: envReference,
  }),
});
