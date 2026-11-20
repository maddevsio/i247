import { z } from 'zod';

export const githubNumberSchema = z.int().positive();
