import { z } from 'zod';

export function configCommandSchema(base: z.ZodObject) {
  const standard = base.extend({ project: z.string().min(1).optional(), format: z.enum(['text', 'json', 'brief', 'markdown']).optional() });
  const reference = base.pick({ config: true, quiet: true }).extend({
    command: z.literal('reference'), project: z.string().min(1).optional(),
    format: z.enum(['text', 'brief', 'md', 'markdown']).optional(),
  });
  return z.discriminatedUnion('command', [
    standard.extend({ command: z.literal('show') }), standard.extend({ command: z.literal('status') }), standard.extend({ command: z.literal('set') }),
    standard.extend({ command: z.literal('apply') }), standard.extend({ command: z.literal('unset') }), standard.extend({ command: z.literal('labels') }), reference,
    base.pick({ config: true, quiet: true }).extend({ command: z.literal('check'), project: z.string().min(1).optional(),
      format: z.enum(['text', 'json', 'brief', 'markdown']).optional() }),
  ]);
}
