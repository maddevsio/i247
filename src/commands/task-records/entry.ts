import { z } from 'zod';
import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };

registerCommand({ ...metadata, fields: { rollback: z.boolean().optional() }, load: async () => {
  const { runTaskRecords } = await import('../../task/task-records.js');
  return runTaskRecords;
} });
