import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { loadConfig } from './config-file.js';
import { authorize } from './authorization.js';
import { renderTaskNew } from './output/task-new.js';
import { markdownLines } from './markdown-source.js';

const english = { columns: ['Field', 'Value'], rows: ['Parent', 'Depends on', 'Blocks'], sections: ['Problem / goal', 'In scope', 'Out of scope', 'Acceptance criteria'] };
const translations: Record<string, typeof english> = {
  en: english,
  ru: { columns: ['Поле', 'Значение'], rows: ['Родитель', 'Зависит от', 'Блокирует'], sections: ['Проблема / цель', 'Входит в задачу', 'Не входит в задачу', 'Критерии готовности'] },
};

function references(value: string | undefined, field: string): number[] {
  if (value === undefined) return [];
  const parts = value.split(',');
  if (!parts.every(part => /^#[1-9][0-9]*$/.test(part) && Number.isSafeInteger(Number(part.slice(1))))) throw new Error(`${field}: expected bare #N references separated by commas`);
  const numbers = parts.map(part => Number(part.slice(1)));
  if (new Set(numbers).size !== numbers.length || (field === 'Parent' && numbers.length > 1)) throw new Error(`${field}: duplicate references or multiple parents`);
  return numbers;
}

function taskText(source: string, locale: typeof english): string {
  if (Buffer.byteLength(source) > 60000 || source.includes('<!--')) throw new Error('Task input exceeds 60000 bytes or contains HTML comments');
  const text = source.replaceAll('\r\n', '\n').trim();
  const lines = markdownLines(text);
  const headings = lines.filter(item => !item.code && /^## /.test(item.line));
  const sections = locale.sections;
  for (const [index, section] of sections.entries()) {
    if (![section, english.sections[index]].some(name => headings[index]?.line === `## ${name}`)) throw new Error(`Expected section ${index + 1}: ## ${section}`);
    const end = headings[index + 1]?.offset ?? text.length;
    if (!text.slice(headings[index].offset + headings[index].line.length, end).trim()) throw new Error(`Empty section: ${section}`);
  }
  if (headings.length !== sections.length || headings[0].offset !== 0) throw new Error('Task must contain exactly four sections and no header or preamble');
  const criteria = lines.filter(item => !item.code && item.offset > headings[3].offset && item.line.trim());
  if (criteria.length === 0) throw new Error('Acceptance criteria must contain unchecked AC-NN checklist items');
  for (const [index, item] of criteria.entries()) {
    const expected = `AC-${String(index + 1).padStart(2, '0')}`;
    if (!new RegExp(`^- \\[ \\] \\*\\*${expected}\\*\\* — \\S.*$`).test(item.line)) throw new Error(`Acceptance criterion ${index + 1}: expected unchecked **${expected}** with non-empty text; missing, duplicate or unordered AC code`);
  }
  const final = criteria.at(-1)!.line;
  if (!final.includes('make check') || !/CI\s+`?check`?/.test(final) || !/head SHA|SHA (?:головы|вершины|кандидата)/.test(final) || !/independent review|независим[а-яё ]+(?:ревью|провер|обзор)/i.test(final)) throw new Error('Final quality criterion must require make check and CI check green on the head SHA; independent review');
  if (!/green|зел[её]н/i.test(final)) throw new Error('Final quality criterion must require green checks');
  let rendered = text;
  for (let index = headings.length - 1; index >= 0; index--) {
    rendered = rendered.slice(0, headings[index].offset) + `## ${sections[index]}` + rendered.slice(headings[index].offset + headings[index].line.length);
  }
  return rendered;
}

/** Validate the entire request and referenced issues before the single creation write. Never retry an uncertain POST automatically. */
export function runTaskNew(values: Record<string, string | boolean | undefined>, positionals: string[], write: (text: string) => void): void {
  const allowed = ['config', 'project', 'role', 'session', 'title', 'input-file', 'parent', 'depends', 'blocks', 'dry-run', 'format'];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) ||
      !values.config || !values.project || !values.role || !values.session || !values.title || !values['input-file']) throw new Error('task-new requires config, project, trusted role/session, title and input-file; no extra arguments');
  const config = loadConfig(String(values.config));
  const role = String(values.role);
  authorize(config, { role, sessionId: String(values.session) }, 'github.update');
  if (role !== config.topology.coordinator) throw new Error('Only the configured coordinator may create tasks');
  const project = Object.hasOwn(config.projects, String(values.project)) ? config.projects[String(values.project)] : undefined;
  if (!project?.githubReadiness) throw new Error('Project has no configured GitHub repository');
  const title = String(values.title).trim();
  if (!title || title.length > 256 || Array.from(title).some(character => character.charCodeAt(0) < 32)) throw new Error('Title must be non-empty, single-line and at most 256 characters');
  const locale = translations[project.language] ?? english;
  const text = taskText(readFileSync(String(values['input-file']), 'utf8'), locale);
  const links = [references(values.parent as string | undefined, 'Parent'), references(values.depends as string | undefined, 'Depends on'), references(values.blocks as string | undefined, 'Blocks')];
  const repository = project.githubReadiness.repository;
  let ready = true;
  for (const number of new Set(links.flat())) {
    let issue: { number: number; state: string; pull_request?: unknown };
    try {
      issue = JSON.parse(execFileSync('gh', ['api', `repos/${repository}/issues/${number}`], { encoding: 'utf8' })) as typeof issue;
    } catch { throw new Error(`Cannot resolve issue #${number} in ${repository}`); }
    if (issue.number !== number || issue.pull_request || !['open', 'closed'].includes(issue.state)) throw new Error(`Invalid issue reference #${number} in ${repository}`);
    if (links[1].includes(number) && issue.state !== 'closed') ready = false;
  }
  const rows = locale.rows.map((name, index) => `| ${name} | ${links[index].map(number => `#${number}`).join(', ') || '—'} |`);
  const body = [`| ${locale.columns.join(' | ')} |`, '| --- | --- |', ...rows, '', text, ''].join('\n');
  const label = ready ? 'ready' : 'waiting';
  const payload = { title, body, labels: [label] };
  if (values['dry-run']) {
    const preview = { dryRun: true, repository, language: project.language, ...payload };
    write(values.format === 'json' ? `${JSON.stringify(preview)}\n` : renderTaskNew(preview));
    return;
  }
  const result = JSON.parse(execFileSync('gh', ['api', '--method', 'POST', `repos/${repository}/issues`, '--input', '-'], { encoding: 'utf8', input: JSON.stringify(payload) })) as { number: number; html_url: string };
  const receipt = { repository, label, issue: result };
  write(values.format === 'json' ? `${JSON.stringify(receipt)}\n` : renderTaskNew(receipt));
}
