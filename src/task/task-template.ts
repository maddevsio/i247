import { defaultPolicy } from '../config/policy.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { markdownLines } from '../cli/markdown-source.js';

export type TaskCommand = (values: Record<string, string | boolean | undefined>, positionals: string[], write: (text: string) => void) => void;

export const english = { sections: ['Problem / goal', 'In scope', 'Out of scope', 'Acceptance criteria'] };
export const translations: Record<string, typeof english> = {
  en: english,
  ru: { sections: ['Проблема / цель', 'Входит в задачу', 'Не входит в задачу', 'Критерии готовности'] },
};

export function references(value: string | undefined, field: string): number[] {
  if (value === undefined) return [];
  const parts = value.split(',');
  if (!parts.every(part => /^#[1-9][0-9]*$/.test(part) && Number.isSafeInteger(Number(part.slice(1))))) throw new VerbRefusal(`${field}: expected bare #N references separated by commas`);
  const numbers = parts.map(part => Number(part.slice(1)));
  if (new Set(numbers).size !== numbers.length || (field === 'Parent' && numbers.length > 1)) throw new VerbRefusal(`${field}: duplicate references or multiple parents`);
  return numbers;
}

export function taskText(source: string, locale: typeof english, limit = defaultPolicy.taskInputBytes, localCheck: 'full' | 'quick' = 'full'): string {
  if (Buffer.byteLength(source) > limit || source.includes('<!--')) throw new VerbRefusal(`Task input exceeds ${limit} bytes or contains HTML comments`);
  const text = source.replaceAll('\r\n', '\n').trim();
  const lines = markdownLines(text);
  const headings = lines.filter(item => !item.code && /^## /.test(item.line));
  const sections = locale.sections;
  requireTaskSections(text, headings, sections);
  const criteria = lines.filter(item => !item.code && item.offset > headings[3].offset && item.line.trim());
  if (criteria.length === 0) throw new VerbRefusal('Acceptance criteria must contain unchecked AC-NN checklist items');
  for (const [index, item] of criteria.entries()) {
    const expected = `AC-${String(index + 1).padStart(2, '0')}`;
    if (!new RegExp(`^- \\[ \\] \\*\\*${expected}\\*\\* — \\S.*$`).test(item.line)) throw new VerbRefusal(`Acceptance criterion ${index + 1}: expected unchecked **${expected}** with non-empty text; missing, duplicate or unordered AC code`);
  }
  const final = criteria.at(-1)!.line;
  requireQualityCriterion(final, localCheck);
  let rendered = text;
  for (let index = headings.length - 1; index >= 0; index--) {
    rendered = rendered.slice(0, headings[index].offset) + `## ${sections[index]}` + rendered.slice(headings[index].offset + headings[index].line.length);
  }
  return rendered;
}

function requireTaskSections(text: string, headings: ReturnType<typeof markdownLines>, sections: string[]) {
  for (const [index, section] of sections.entries()) {
    if (![section, english.sections[index]].some(name => headings[index]?.line === `## ${name}`)) throw new VerbRefusal(`Expected section ${index + 1}: ## ${section}; found ${headings[index]?.line ?? "end of input"}; expected order: ${sections.join(", ")}`);
    const end = headings[index + 1]?.offset ?? text.length;
    if (!text.slice(headings[index].offset + headings[index].line.length, end).trim()) throw new VerbRefusal(`Empty section: ${section}`);
  }
  if (headings.length !== sections.length || headings[0].offset !== 0) throw new VerbRefusal(`Task must contain exactly four sections and no header or preamble; found ${headings[4]?.line ?? 'preamble'}; expected order: ${sections.join(', ')}; remove the extra heading or preamble`);
}

function requireQualityCriterion(final: string, localCheck: 'full' | 'quick') {
  if (!final.includes(localCheck === 'quick' ? 'make quick' : 'make check') || !/CI\s+`?check`?/.test(final) || !/head SHA|SHA (?:головы|вершины|кандидата)/.test(final) || !/independent review|независим[а-яё ]+(?:ревью|провер|обзор)/i.test(final)) throw new VerbRefusal(`Final quality criterion must require make ${localCheck === 'quick' ? 'quick' : 'check'} and CI check green on the head SHA; independent review`);
  if (!/green|зел[её]н/i.test(final)) throw new VerbRefusal('Final quality criterion must require green checks');
}
