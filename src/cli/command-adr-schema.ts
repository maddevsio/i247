import { z } from 'zod';
import { adrIdentifier } from '../adr/adr-schema.js';

export function adrCommandSchema(base: z.ZodObject) {
  const common = base.pick({ config: true, project: true, format: true, quiet: true });
  const id = adrIdentifier;
  return z.discriminatedUnion('command', [
    common.extend({ command: z.literal('list'), tag: z.string().min(1).optional(), status: z.enum(['accepted', 'superseded', 'deprecated']).optional() }),
    common.extend({ command: z.literal('show'), id }),
    common.extend({ command: z.literal('new'), title: z.string().min(1), tags: z.string().min(1) }),
    common.extend({ command: z.literal('supersede'), id, 'replacement-id': id }),
    common.extend({ command: z.literal('archive'), id }),
    common.extend({ command: z.literal('check') }),
  ]);
}
