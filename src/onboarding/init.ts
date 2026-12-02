import { z } from 'zod';
import { parseConfig } from '../config/config.js';
import type { CliContext } from '../cli/input.js';
import { parse, parseDocument } from 'yaml';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { probe } from './process.js';
import { VerbRefusal } from '../model/verb-refusal.js';

type WorkflowSetup = { project: string; environmentId: string };

const bootstrapSchema = z.looseObject({
  roles: z.record(z.string(), z.unknown()),
});

function repositoryFacts(root: string) {
  const raw = probe('gh', ['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef,primaryLanguage,isInOrganization'], root);
  if (!raw) throw new VerbRefusal('Cannot detect GitHub repository; run gh auth login and gh repo view from the target checkout');
  const repo = JSON.parse(raw) as { nameWithOwner: string; defaultBranchRef: { name: string }; primaryLanguage: { name: string } | null; isInOrganization: boolean };
  if (repo.isInOrganization === false) {
    throw new VerbRefusal('tasks.driver: Declarative init requires native issue fields. Run init in an organization repository with native fields, or configure the separate scheduler with the labels driver.');
  }
  const login = probe('gh', ['api', 'user', '--jq', '.login'], root);
  if (!login) throw new VerbRefusal('Cannot detect publishing login; run gh auth status');
  const workflows = probe('gh', ['api', `repos/${repo.nameWithOwner}/actions/workflows`], root);
  if (!workflows) throw new VerbRefusal('Cannot detect CI; run gh workflow list and configure a candidate workflow');
  const candidates = (JSON.parse(workflows) as { workflows: { path: string }[] }).workflows;
  const workflow = candidates.find(row => /\/check\.ya?ml$/.test(row.path)) ?? candidates[0];
  const filename = workflow?.path ?? '.github/workflows/check.yml';
  const path = join(root, filename);
  const ci = existsSync(path) ? parse(readFileSync(path, 'utf8')) as { jobs: Record<string, { name?: string }> } : { jobs: { check: {} } };
  const jobs = Object.entries(ci.jobs).map(([id, job]) => job.name ?? id);
  return { ...repo, login, workflow: filename.split('/').at(-1)!, jobs };
}

/** Render from the maintained example, preserving its field explanations. */
export function renderInitialConfig(root: string, workflow: WorkflowSetup) {
  const facts = repositoryFacts(root);
  const id = facts.nameWithOwner.split('/')[1].toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^[^a-z]+/, 'project-');
  const doc = parseDocument(readFileSync(new URL('../../i247.bootstrap.yaml', import.meta.url), 'utf8'));
  for (const key of ['harnessSmoke', 't3', 'capacitySource']) doc.delete(key);
  const standard = bootstrapSchema.parse(doc.toJS());
  doc.set('id', id);
  const prefix: string[] = [];
  const retained = ['ci', 'delivery', 'root', 'tasks', 'priorities', 'language', 'findingClasses', 'verification', 'githubReadiness', 'context', 'policy', 'decisions', 'workflow'];
  for (const key of Object.keys(standard)) if (!retained.includes(key) && !['version', 'id', 'profiles', 'roles', 'state'].includes(key)) doc.deleteIn([...prefix, key]);
  doc.setIn([...prefix, 'root'], '.');
  doc.setIn([...prefix, 'context'], existsSync(join(root, 'README.md')) ? { entry: 'README.md' } : {});
  doc.setIn([...prefix, 'githubReadiness', 'repository'], facts.nameWithOwner);
  doc.setIn([...prefix, 'githubReadiness', 'bodyWriter'], facts.login);
  doc.setIn([...prefix, 'githubReadiness', 'requiredChecks'], facts.jobs);
  doc.setIn([...prefix, 'githubReadiness', 'ciSource'], { repository: facts.nameWithOwner, workflow: facts.workflow, requiredJobs: facts.jobs });
  doc.set('t3', {
    environmentId: workflow.environmentId,
    management: { ref: 'i247-management', params: { project: workflow.project } },
  });
  for (const role of Object.keys(standard.roles)) doc.deleteIn(['roles', role, 'context']);
  doc.commentBefore = ` Generated for ${facts.nameWithOwner}; default branch: ${facts.defaultBranchRef.name}; source language: ${facts.primaryLanguage?.name ?? 'unknown'}.\n Artifact language defaults to en; edit language and provider profiles for your team.\n Review detected CI job names and the manual CI identity contract before bootstrap.\n No delivery authority or actual T3 thread identity is inferred.`;
  parseConfig(doc.toJS(), root);
  return { id, text: String(doc) };
}

function workflowSetup(values: CliContext['values']): WorkflowSetup {
  const project = values['t3-project'];
  const environmentId = values['t3-environment'];
  if (typeof project !== 'string' || typeof environmentId !== 'string') {
    throw new VerbRefusal('Workflow setup requires both --t3-project and --t3-environment.');
  }
  return { project, environmentId };
}

export async function runInit({ values, output }: CliContext) {
  const path = resolve('i247.yaml');
  if (values.config && resolve(values.config) !== path) throw new VerbRefusal('init writes only the target root i247.yaml; run from the target root without --config');
  if (existsSync(path)) throw new VerbRefusal(`Refusing to overwrite ${path}; inspect it with i247 config check`);
  const generated = renderInitialConfig(process.cwd(), workflowSetup(values));
  if (!values.defaults) {
    process.stdout.write(generated.text);
    if (!process.stdin.isTTY) throw new VerbRefusal('Confirmation requires a terminal; inspect the config facts and use --defaults for non-interactive initialization');
    const reader = createInterface({ input: process.stdin, output: process.stdout });
    try { if ((await reader.question('Write root i247.yaml? [y/N] ')).toLowerCase() !== 'y') return; }
    finally { reader.close(); }
  }
  writeFileSync(path, generated.text, { flag: 'wx' });
  output({ path, project: generated.id }, () => `Created ${path}\nnext: i247 hello\n`);
}
