import { english } from '../../src/config/task-headings.js';

/** Localized, complete task source shared by dependency and integration scenarios. */
export const dependencyHeader = (value: string, label = 'Depends on') => {
  const locale = label === 'Зависит от' ? { sections: ['Проблема / цель', 'Входит в задачу', 'Не входит в задачу', 'Критерии готовности'] } : english;
  return `${locale.sections.map((section, index) => `## ${section}\n${index === 3 ? '- [ ] **AC-01** — make check and CI check green on the head SHA; independent review' : `Done (${label}: ${value})`}`).join('\n\n')}`;
};
