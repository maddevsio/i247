import { expect, it } from 'vitest';
import { taskHeadings, taskSectionsSchema, english } from '../../src/config/task-headings.js';
import { requirementsText } from '../../src/cli/markdown-source.js';
import { acceptanceCriteria } from '../../src/pr/pr-body-input.js';

it('validates configured names and retains the English default', () => {
  expect(taskHeadings({})).toEqual(english);
  for (const names of [[], ['a', 'b', 'c', 'c'], ['a', 'b', 'c', '# AC'], ['a', 'b', 'c', 'AC\nother']]) {
    expect(taskSectionsSchema.safeParse(names).success).toBe(false);
  }
});

it('maps configured adoption sections without unrelated prose and names missing headings', () => {
  const names = ['Проблема / цель', 'В рамках', 'Вне рамок', 'Критерии готовности'];
  const snapshot = names.map(name => `## ${name}\nОписание`).join('\n\n');
  expect(requirementsText(`## History\nOld\n\n${snapshot}\n\n## Discussion\nOther`, names)).toBe(snapshot);
  expect(() => requirementsText('## Unknown\nText', names)).toThrow(names.map(name => `## ${name}`).join(', '));
  expect(() => requirementsText(snapshot.replace('## В рамках', '## Unknown'), names)).toThrow(names.map(name => `## ${name}`).join(', '));
});

it('ignores fenced ACs and headings when finding configured acceptance criteria', () => {
  const snapshot = '```md\n## Acceptance criteria\n- [ ] **AC-99**\n```\n## Acceptance criteria\n```\n- [ ] **AC-98**\n```\n- [ ] **AC-01**';
  expect(acceptanceCriteria(snapshot)).toEqual(['AC-01']);
});

it.each([{ sections: undefined }, { sections: ['Проблема / цель', 'В рамках', 'Вне рамок', 'Критерии готовности'] }])('names all expected headings for partial templates ($sections)', ({ sections }) => {
  const names = sections ?? english.sections;
  const partial = names.slice(0, 3).map(name => `## ${name}\nText`).join('\n\n');
  expect(() => requirementsText(partial, sections)).toThrow(`expected headings: ${names.map(name => `## ${name}`).join(', ')}`);
});
