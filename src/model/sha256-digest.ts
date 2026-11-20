import { z } from 'zod';

export const sha256DigestSchema = z.string().regex(/^[a-f0-9]{64}$/);
