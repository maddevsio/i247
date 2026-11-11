import { github, readinessForIssue, verifyBodyWriter } from './pr-observation.js';
import { issueRequirements } from './task-observation.js';
import { metadataStart, metadataEnd, readBodyState, refusePendingPublication } from './github-body.js';
import { taskState } from './task-state.js';
import { VerbRefusal } from './verb-refusal.js';
import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { loadConfig } from './config-file.js';
import { retiredPublicationBody, supersedePublications } from './publication-state.js';
import { authorize } from './authorization.js';
import { english, translations, taskText, references, renderTaskTemplate } from './task-template.js';
import { managedSection } from './markdown-source.js';

/** Edit requirements and admission labels; retain managed evidence bound to its original hash. */
export function runTaskEdit(values: Record<string, string | boolean | undefined>, positionals: string[], write: (text: string) => void): void {
  try {
    const allowed = ['config', 'project', 'role', 'session', 'issue', 'input-file', 'dry-run', 'format', 'state'];
    if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) ||
        !values.config || !values.project || !values.role || !values.session || (!values['input-file'] && values.state === undefined)) throw new Error('task-edit requires config, project, trusted role/session, issue and input-file or state; no extra arguments');
    const requestedState = taskState(values.state);
    const number = z.coerce.number().int().positive().safe().parse(values.issue);
    const config = loadConfig(String(values.config));
    const actor = { role: String(values.role), sessionId: String(values.session) };
    authorize(config, actor, 'github.update');
    if (actor.role !== config.topology.coordinator && actor.role !== 'root') throw new Error('Only root or the configured coordinator may edit tasks');
    const project = Object.hasOwn(config.projects, String(values.project)) ? config.projects[String(values.project)] : undefined;
    if (!project?.githubReadiness) throw new Error('Project has no configured GitHub repository');
    const settings = readinessForIssue({ ...project.githubReadiness, root: project.root }, number);
    const endpoint = `repos/${settings.repository}/issues/${number}`;
    const schema = z.object({ number: z.literal(number), body: z.string(), html_url: z.literal(`https://github.com/${settings.repository}/issues/${number}`), labels: z.array(z.object({ name: z.string() })), pull_request: z.never().optional() });
    const original = schema.parse(github(endpoint));
    const locale = translations[project.language] ?? english;
    const input = (values['input-file'] ? readFileSync(String(values['input-file']), 'utf8') : issueRequirements(original.body)).replaceAll('\r\n', '\n').trim();
    const lines = input.split('\n');
    if (lines[0] !== `| ${locale.columns.join(' | ')} |` || lines[1] !== '| --- | --- |') throw new Error('Expected task header table in project language');
    const links = locale.rows.map((row, index) => {
      const prefix = `| ${row} | `;
      const line = lines[index + 2];
      if (!line?.startsWith(prefix) || !line.endsWith(' |')) throw new Error(`Expected header row: ${row}`);
      const value = line.slice(prefix.length, -2);
      return references(value === '—' ? undefined : value.replaceAll(', ', ','), english.rows[index]);
    });
    const text = taskText(lines.slice(5).join('\n'), locale);
    const { body: requirements, ready } = renderTaskTemplate(settings.repository, locale, text, links);
    const label = requestedState === 'backlog' ? 'backlog' : ready ? 'ready' : 'waiting';
    if (original.labels.some(l => l.name === 'backlog') && requestedState === 'auto' && actor.role !== 'root') throw new VerbRefusal('Only root may leave backlog with task-edit STATE=auto');
    const labels = [...original.labels.map(l => l.name).filter(name => !['ready', 'waiting', 'backlog'].includes(name)), label];
    const state = readBodyState(original.body, original.html_url);
    supersedePublications(settings, state);
    refusePendingPublication(state);
    if (!state && values['input-file']) throw new Error('task-edit requires existing managed metadata; no migration');
    const source = retiredPublicationBody(settings, original.body, original.html_url);
    const sections = [[metadataStart, metadataEnd], ['<!-- project-24-7:execution:start -->', '<!-- project-24-7:execution:end -->']]
      .flatMap(([start, end]) => {
        const section = managedSection(source, start, end);
        return section ? [section] : [];
      }).sort((a, b) => a.start - b.start);
    if (sections.length === 2 && sections[0].end > sections[1].start) throw new Error('Overlapping managed sections');
    const body = sections.map(section => source.slice(section.start, section.end)).join('\n\n') + '\n\n' + requirements;
    if (!values['dry-run']) {
      verifyBodyWriter(settings);
      if (JSON.stringify(schema.parse(github(endpoint))) !== JSON.stringify(original)) throw new Error('Issue changed before edit; read again before retry');
      github(endpoint, { body, labels });
      const after = schema.parse(github(endpoint));
      if (after.body !== body || JSON.stringify(after.labels.map(l => l.name).sort()) !== JSON.stringify([...labels].sort())) throw new Error('Task edit readback mismatch; inspect before retry');
    }
    const next = `Owner must run make task-reconcile PROJECT=${values.project} ROLE=<owner-role> SESSION=<assigned-thread> ISSUE=${number}`;
    write(values.format === 'json' ? `${JSON.stringify({ issue: number, body, labels, next, dryRun: Boolean(values['dry-run']) })}\n` : `task-edit ${values['dry-run'] ? 'validated (dry run)' : 'updated'} #${number}\n${body}\nnext: ${next}\n`);
  } catch (error) {
    if (error instanceof VerbRefusal) throw error;
    throw new VerbRefusal(String(error));
  }
}
