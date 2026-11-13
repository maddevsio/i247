import { expect, it } from 'vitest';
import { operationalRows } from '../fixtures/conformance/operational.js';

const reference = [
  'Example: examples/factory.yaml',
  'Key\tType\tDefault\tOperational\tDescription',
  'projects.*.ci.runners\tinteger\t1\tyes\tRunner count',
  'projects.*.context\tobject\t{}\tno\tContext',
  'projects.*.providers.*.spend\tboolean\tfalse\tyes\tSpend',
  'projects.*.windows\tarray\t—\tyes\tWhole array',
  'projects.*.windows[].threshold\tinteger\t1\tyes\tNested array field',
].join('\n');

it('uses defaults, configured dictionary members, whole arrays and recorded override sources', () => {
  expect(operationalRows(reference, { providers: { claude: {} }, windows: [{ threshold: 2 }] }, [
    { key: 'ci.runners', value: 2, source: 'github-variables' },
  ])).toEqual([
    { key: 'ci.runners', value: 2, source: 'github-variables' },
    { key: 'providers.claude.spend', value: false, source: 'tracked' },
    { key: 'windows', value: [{ threshold: 2 }], source: 'tracked' },
  ]);
});

it('discovers a newly declared optional operational key from the reference', () => {
  const evolved = `${reference}\nprojects.*.newKey\tstring\t—\tyes\tOptional new key`;
  const fixture = { newKey: 'added' };
  expect(operationalRows(evolved, fixture)).toEqual([
    ...operationalRows(reference, fixture), { key: 'newKey', value: 'added', source: 'tracked' },
  ]);
  expect(operationalRows(evolved, {})).toEqual(operationalRows(reference, {}));
});

it('refuses stale recorded overrides rather than silently accepting an unknown key', () => {
  expect(() => operationalRows(reference, {}, [{ key: 'unknown', value: 2, source: 'github-variables' }]))
    .toThrow('Recorded override is not a configured operational key: unknown');
});
