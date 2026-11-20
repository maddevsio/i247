import { z } from 'zod';

export const commitShaSchema = z.string().regex(/^[a-f0-9]{40}$/);
