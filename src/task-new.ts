import { issueWriter } from './issue-writer.js';
import { githubExec as execFileSync } from './github-process.js';
import { readFileSync } from 'node:fs';
import { renderTaskNew } from './output/task-new.js';
import { english, translations, taskText, references, renderTaskTemplate } from './task-template.js';

/** Validate the entire request and referenced issues before the single creation write. Never retry an uncertain POST automatically. */
export function runTaskNew(values: Record<string, string | boolean | undefined>, positionals: string[], write: (text: string) => void): void {
  const allowed = ['config', 'project', 'role', 'session', 'title', 'input-file', 'parent', 'depends', 'blocks', 'found-in', 'dry-run', 'format'];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) ||
      !values.config || !values.project || !values.role || !values.session || !values.title || !values['input-file']) throw new Error('task-new requires config, project, trusted role/session, title and input-file; no extra arguments');
  const { project, readiness } = issueWriter(values, false);
  const title = String(values.title).trim();
  if (!title || title.length > 256 || Array.from(title).some(character => character.charCodeAt(0) < 32)) throw new Error('Title must be non-empty, single-line and at most 256 characters');
  const locale = translations[project.language] ?? english;
  const text = taskText(readFileSync(String(values['input-file']), 'utf8'), locale);
  const links = [references(values.parent as string | undefined, 'Parent'), references(values.depends as string | undefined, 'Depends on'), references(values.blocks as string | undefined, 'Blocks')];
  const foundIn = references(values['found-in'] as string | undefined, 'Found in');
  if (foundIn.length > 1) throw new Error('Found in requires one finding');
  if (foundIn.length) links.push(foundIn);
  const repository = readiness.repository;
  const { body, ready } = renderTaskTemplate(repository, locale, text, links);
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
