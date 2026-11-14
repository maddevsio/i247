import { expect, it } from 'vitest';
import { z } from 'zod';
import { schemaConfigError } from '../../src/config/config-diagnostics.js';

it('derives repair examples from schema types, defaults, literals, enums and unions', () => {
  const fields = {
    defaulted: z.string().default('value'), literal: z.literal(1), choice: z.enum(['yes', 'no']),
    union: z.union([z.string(), z.number()]), flag: z.boolean(), count: z.number().min(3),
    integer: z.number().int(), array: z.array(z.string()), object: z.object({ value: z.string() }),
  };
  const schema = z.strictObject(fields);
  const result = schema.safeParse({ defaulted: 0, literal: 0, choice: 0, union: false, flag: 0, count: 'x', integer: 'x', array: 0, object: 0 });
  if (result.success) throw new Error('Expected invalid input');
  expect(schemaConfigError(result.error, schema).problems.map(row => row.example)).toEqual([
    'value', 1, 'yes', 'example', true, 3, 1, ['example'], { value: 'example' },
  ]);
});

it('locates array and dictionary members and root errors', () => {
  const schema = z.record(z.string(), z.array(z.number()));
  const parsed = schema.safeParse({ list: ['wrong'] });
  if (parsed.success) throw new Error('Expected invalid input');
  expect(schemaConfigError(parsed.error, schema).problems[0]).toMatchObject({ path: 'list[0]', example: 1 });
  const root = z.string().safeParse(0);
  if (root.success) throw new Error('Expected invalid input');
  expect(schemaConfigError(root.error, z.string()).problems[0].path).toBe('$');
});

it('formats dictionary shapes and fields inside discriminated variants', () => {
  const schema = z.object({
    records: z.record(z.string(), z.string()),
    store: z.discriminatedUnion('driver', [z.object({ driver: z.literal('file'), path: z.string() }), z.object({ driver: z.literal('remote'), id: z.string() })]),
  });
  const parsed = schema.safeParse({ records: 0, store: { driver: 'file', path: 0 } });
  if (parsed.success) throw new Error('Expected invalid input');
  const problems = schemaConfigError(parsed.error, schema).problems;
  expect(problems[0]).toMatchObject({ path: 'records', example: {} });
  expect(problems[1]).toMatchObject({ path: 'store.path', example: { driver: 'file', path: 'example' } });
});
