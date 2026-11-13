import { expect, it } from 'vitest';
import { legacyMetadata } from '../src/metadata-legacy.js';

const header = (parent = '—', depends = '—', blocks = '—') => `| Field | Value |\n| --- | --- |\n| Parent | ${parent} |\n| Depends on | ${depends} |\n| Blocks | ${blocks} |`;

it('imports only the unmanaged leading header, preserving history, code and finding provenance', () => {
  const history = `<!-- project-24-7:metadata:start -->\n${header('#99')}\n<!-- project-24-7:metadata:end -->\n`;
  const body = history + header('#1', '#2, #3', '#4') + '\n| Found in | #5 |\n\n## Problem / goal\n\n```md\n' + header('#88') + '\n```';
  const result = legacyMetadata(body, ['priority:critical', 'kind:bug', 'finding', 'ready', 'other']);
  expect(result.links).toEqual([[1], [2, 3], [4]]);
  expect(result.priority).toBe('critical');
  expect(result.type).toBe('Bug');
  expect(result.removeLabels).toEqual(['priority:critical', 'kind:bug']);
  expect(result.body).toContain(history);
  expect(result.body).toContain('## Problem / goal\n\nFound in: #5');
  expect(result.body).toContain(header('#88'));
  expect(result.body).not.toContain('| Parent | #1 |');
});

it('supports localized legacy input, unlabelled tasks and already migrated/no-header issues', () => {
  const ru = header().replace('Field | Value', 'Поле | Значение').replace('Parent', 'Родитель').replace('Depends on', 'Зависит от').replace('Blocks', 'Блокирует');
  expect(legacyMetadata(ru, []).type).toBe('Task');
  const body = '## Problem / goal\n\nprose | Depends on | #8 |\n```md\n' + header() + '\n```';
  expect(legacyMetadata(body, ['finding'])).toEqual({ body, links: null, priority: undefined, type: undefined, removeLabels: [] });
  expect(legacyMetadata('', ['type:feature']).type).toBe('Feature');
});

it('refuses malformed, unsafe or ambiguous legacy metadata before generating a plan', () => {
  for (const body of [header().replace('| --- | --- |', '| xx | --- |'), header().replace('| Blocks | — |', ''), header('#1, #2'), header('—', '#0'), header('—', '#9007199254740992'), header('—', '#1 #1')]) expect(() => legacyMetadata(body, [])).toThrow('Migration:');
  expect(() => legacyMetadata(header(), ['priority:high', 'priority:low'])).toThrow('conflicting priority');
  expect(() => legacyMetadata(header(), ['bug', 'kind:feature'])).toThrow('conflicting issue kind');
  expect(() => legacyMetadata(header(), ['kind:unknown'])).toThrow('unknown legacy issue kind');
});

it('refuses incomplete separators and provenance with no section, while tolerating table indentation', () => {
  expect(() => legacyMetadata('| Field | Value |', [])).toThrow('separator');
  expect(() => legacyMetadata(header().replace('Field | Value', 'Field | Wrong'), [])).toThrow('header columns');
  expect(() => legacyMetadata(header() + '\n| Found in | #0 |', [])).toThrow('invalid Found in');
  expect(() => legacyMetadata(header() + '\n| Found in | #2 |', [])).toThrow('provenance requires a task section');
  expect(legacyMetadata(header().split('\n').map(line => '  ' + line).join('\n'), []).links).toEqual([[], [], []]);
});
