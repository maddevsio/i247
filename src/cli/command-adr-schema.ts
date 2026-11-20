import { z } from 'zod';
import { adrIdentifier } from '../adr/adr-schema.js';

const text = z.string().min(1);
const list = { command: z.literal('list'), tag: text.optional(), status: z.enum(['accepted', 'superseded', 'deprecated']).optional() };
const show = { command: z.literal('show'), id: adrIdentifier };
const create = { command: z.literal('new'), title: text, tags: text };
const supersede = { command: z.literal('supersede'), id: adrIdentifier, 'replacement-id': adrIdentifier };
const archive = { command: z.literal('archive'), id: adrIdentifier };
const check = { command: z.literal('check') };

export function adrCommandOptions(base: z.ZodObject) {
  const common = base.pick({ config: true, format: true, quiet: true });
  return [
    common.extend(list),
    common.extend(show),
    common.extend(create),
    common.extend(supersede),
    common.extend(archive),
    common.extend(check),
  ] as const;
}
