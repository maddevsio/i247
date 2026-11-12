import { defaultPolicy } from './policy.js';
import { VerbRefusal } from './verb-refusal.js';
import { githubExec as execFileSync, rethrowGithubRateLimit } from './github-process.js';
import { markdownLines } from './markdown-source.js';

export type TaskCommand = (values: Record<string, string | boolean | undefined>, positionals: string[], write: (text: string) => void) => void;

export const english = { columns: ['Field', 'Value'], rows: ['Parent', 'Depends on', 'Blocks'], sections: ['Problem / goal', 'In scope', 'Out of scope', 'Acceptance criteria'] };
export const translations: Record<string, typeof english> = {
  en: english,
  ru: { columns: ['Поле', 'Значение'], rows: ['Родитель', 'Зависит от', 'Блокирует'], sections: ['Проблема / цель', 'Входит в задачу', 'Не входит в задачу', 'Критерии готовности'] },
};

export function references(value: string | undefined, field: string): number[] {
  if (value === undefined) return [];
  const parts = value.split(',');
  if (!parts.every(part => /^#[1-9][0-9]*$/.test(part) && Number.isSafeInteger(Number(part.slice(1))))) throw new VerbRefusal(`${field}: expected bare #N references separated by commas`);
  const numbers = parts.map(part => Number(part.slice(1)));
  if (new Set(numbers).size !== numbers.length || (field === 'Parent' && numbers.length > 1)) throw new VerbRefusal(`${field}: duplicate references or multiple parents`);
  return numbers;
}

/** Parse the optional header once; callers supply the authoritative references. */
export function taskInput(source: string, locale: typeof english, links?: number[][]) {
  const lines = source.replaceAll('\r\n', '\n').trim().split('\n');
  let header: number[][] | undefined;
  if (lines[0].startsWith('|')) {
    if (lines[0] !== `| ${locale.columns.join(' | ')} |` || lines[1] !== '| --- | --- |') throw new VerbRefusal('Expected task header table in project language; copy the template header or omit it');
    header = locale.rows.map((row, index) => {
      const prefix = `| ${row} | `;
      const line = lines[index + 2];
      if (!line?.startsWith(prefix) || !line.endsWith(' |')) throw new VerbRefusal(`Expected header row: ${row}; copy all three template rows`);
      const value = line.slice(prefix.length, -2);
      return references(value === '—' ? undefined : value.replaceAll(', ', ','), english.rows[index]);
    });
    const found = /^\| Found in \| (#[1-9][0-9]*) \|$/.exec(lines[5]);
    if (found) header.push(references(found[1], 'Found in'));
    lines.splice(0, found ? 6 : 5);
  }
  if (links && header && JSON.stringify(header) !== JSON.stringify(links)) throw new VerbRefusal('Task header references must match parameters or existing header; correct or omit the input header');
  return { text: lines.join('\n'), links: header ?? links };
}

export function taskText(source: string, locale: typeof english, limit = defaultPolicy.taskInputBytes): string {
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
  requireQualityCriterion(final);
  let rendered = text;
  for (let index = headings.length - 1; index >= 0; index--) {
    rendered = rendered.slice(0, headings[index].offset) + `## ${sections[index]}` + rendered.slice(headings[index].offset + headings[index].line.length);
  }
  return rendered;
}

export function renderTaskTemplate(repository: string, locale: typeof english, text: string, links: number[][]) {
  let ready = true;
  for (const number of new Set(links.flat())) {
    let issue: { number: number; state: string; pull_request?: unknown };
    try {
      issue = JSON.parse(execFileSync('gh', ['api', `repos/${repository}/issues/${number}`], { encoding: 'utf8' })) as typeof issue;
    } catch (error) { rethrowGithubRateLimit(error); throw new Error(`Cannot resolve issue #${number} in ${repository}`, { cause: error }); }
    if (issue.number !== number || issue.pull_request || !['open', 'closed'].includes(issue.state)) throw new VerbRefusal(`Invalid issue reference #${number} in ${repository}`);
    if (links[1].includes(number) && issue.state !== 'closed') ready = false;
  }
  const names = links.length > 3 ? [...locale.rows, 'Found in'] : locale.rows;
  const rows = names.map((name, index) => `| ${name} | ${links[index].map(number => `#${number}`).join(', ') || '—'} |`);
  const body = [`| ${locale.columns.join(' | ')} |`, '| --- | --- |', ...rows, '', text, ''].join('\n');
  return { body, ready };
}

function requireTaskSections(text: string, headings: ReturnType<typeof markdownLines>, sections: string[]) {
  for (const [index, section] of sections.entries()) {
    if (![section, english.sections[index]].some(name => headings[index]?.line === `## ${name}`)) throw new VerbRefusal(`Expected section ${index + 1}: ## ${section}; found ${headings[index]?.line ?? "end of input"}; expected order: ${sections.join(", ")}`);
    const end = headings[index + 1]?.offset ?? text.length;
    if (!text.slice(headings[index].offset + headings[index].line.length, end).trim()) throw new VerbRefusal(`Empty section: ${section}`);
  }
  if (headings.length !== sections.length || headings[0].offset !== 0) throw new VerbRefusal(`Task must contain exactly four sections and no header or preamble; found ${headings[4]?.line ?? 'preamble'}; expected order: ${sections.join(', ')}; remove the extra heading or preamble`);
}

function requireQualityCriterion(final: string) {
  if (!final.includes('make check') || !/CI\s+`?check`?/.test(final) || !/head SHA|SHA (?:головы|вершины|кандидата)/.test(final) || !/independent review|независим[а-яё ]+(?:ревью|провер|обзор)/i.test(final)) throw new VerbRefusal('Final quality criterion must require make check and CI check green on the head SHA; independent review');
  if (!/green|зел[её]н/i.test(final)) throw new VerbRefusal('Final quality criterion must require green checks');
}
