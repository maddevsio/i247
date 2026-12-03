import { expect, it } from 'vitest';
import { z } from 'zod';
import { configSchema, parseConfig } from '../../src/config/config.js';
import { configuration } from '../fixtures/config-fixture.js';
import { schemaConfigError } from '../../src/config/config-diagnostics.js';

const exampleSchema = z.strictObject({
    defaulted: z.string().default('value'), literal: z.literal(1), choice: z.enum(['yes', 'no']),
    union: z.union([z.string(), z.object({ value: z.number() })]), flag: z.boolean(), count: z.number().min(3),
    integer: z.int(), array: z.array(z.string()), object: z.object({ value: z.string() }),
});
const variantSchema = z.object({
    records: z.record(z.string(), z.string()),
    store: z.discriminatedUnion('driver', [z.object({ driver: z.literal('file'), path: z.string() }), z.object({ driver: z.literal('remote'), id: z.string() })]),
  });
const listDictionarySchema = z.record(z.string(), z.array(z.number()));
const rootSchema = z.string();
const opaqueSchema = z.unknown().refine(value => typeof value === 'string', 'Expected text');

it('derives repair examples from schema types, defaults, literals, enums and unions', () => {
  const result = exampleSchema.safeParse({ defaulted: 0, literal: 0, choice: 0, union: false, flag: 0, count: 'x', integer: 'x', array: 0, object: 0 });
  if (result.success) throw new Error('Expected invalid input');
  expect(schemaConfigError(result.error, exampleSchema).problems.map(row => row.example)).toEqual([
    'value', 1, 'yes', 'example', true, 3, 1, ['example'], { value: 'example' },
  ]);
});

it('locates array and dictionary members and root errors', () => {
  const parsed = listDictionarySchema.safeParse({ list: ['wrong'] });
  if (parsed.success) throw new Error('Expected invalid input');
  expect(schemaConfigError(parsed.error, listDictionarySchema).problems[0]).toMatchObject({ path: 'list[0]', example: 1 });
  const root = rootSchema.safeParse(0);
  if (root.success) throw new Error('Expected invalid input');
  expect(schemaConfigError(root.error, rootSchema).problems[0].path).toBe('$');
});

it('provides a generic example when a refinement has no JSON Schema type', () => {
  const result = opaqueSchema.safeParse(false);
  if (result.success) throw new Error('Expected invalid input');
  expect(schemaConfigError(result.error, opaqueSchema).problems[0]).toMatchObject({ path: '$', example: 'example' });
});

it('formats dictionary shapes and fields inside discriminated variants', () => {
  for (const [store, path, example] of [
    [{ driver: 'file', path: 0 }, 'store.path', 'example'],
    [{ driver: 'remote', id: 0 }, 'store.id', 'example'],
    [{ driver: 'missing' }, 'store.driver', { driver: 'file', path: 'example' }],
    [null, 'store', { driver: 'file', path: 'example' }],
  ] as const) {
    const input = { records: 0, store };
    const parsed = variantSchema.safeParse(input);
    if (parsed.success) throw new Error('Expected invalid input');
    const problems = schemaConfigError(parsed.error, variantSchema, input).problems;
    expect(problems[0]).toMatchObject({ path: 'records', example: {} });
    expect(problems[1]).toMatchObject({ path, example });
  }
});

it('provides a schema-valid repair for a constrained workflow string', () => {
  const input = configuration();
  const ci = input.githubReadiness!.ciSource!;
  Object.assign(ci, { workflow: 42 });
  const parsed = configSchema.safeParse(input);
  if (parsed.success) throw new Error('Expected invalid input');
  const problem = schemaConfigError(parsed.error, configSchema, input).problems[0];
  expect(problem).toMatchObject({ path: 'githubReadiness.ciSource.workflow', example: 'check.yml' });
  Object.assign(ci, { workflow: problem.example });
  expect(() => parseConfig(input)).not.toThrow();
});

it('refuses the obsolete handover key with removal guidance', () => {
  const input = configuration();
  expect(() => parseConfig(input)).not.toThrow();
  expect(() => parseConfig({ ...input, handover: { driver: 'github', issue: 461 } }))
    .toThrow('Remove the obsolete top-level handover key from the configuration file');
  expect(configSchema.safeParse({ ...input, handover: { driver: 'github', issue: 461 } }).success).toBe(false);
});

it.each([null, 'invalid'])('retains the root object diagnostic for %j', input => {
  expect(() => parseConfig(input)).toThrow('expected object');
});
