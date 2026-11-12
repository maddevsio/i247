import { english, translations } from '../src/task-template.js';

/** Localized, complete task source shared by dependency and integration scenarios. */
export const dependencyHeader = (value: string, label = 'Depends on') => {
  const locale = label === 'Зависит от' ? translations.ru : english;
  return `| ${locale.columns.join(' | ')} |\n| --- | --- |\n${locale.rows.map((row, index) => `| ${row} | ${index === 1 ? value : '—'} |`).join('\n')}\n\n${locale.sections.map((section, index) => `## ${section}\n${index === 3 ? '- [ ] **AC-01** — make check and CI check green on the head SHA; independent review' : 'Done'}`).join('\n\n')}`;
};
