import { z } from 'zod';

const taskMetadataTextLimit = 4_096;
export const taskMetadataText = z.string().trim().min(1).max(taskMetadataTextLimit);
