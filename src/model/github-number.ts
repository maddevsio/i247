import { z } from 'zod';

export const githubNumberSchema = z.number().int().positive();
