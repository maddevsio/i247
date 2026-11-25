import { z } from 'zod';
import { parseConfig } from '../config/config.js';
import type { CliContext } from '../cli/cli-input.js';
import { parse, parseDocument } from 'yaml';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { probe } from './process.js';
import { VerbRefusal } from '../model/verb-refusal.js';

type WorkflowSetup = { project: string; environmentId: string };

const bootstrapSchema = z.looseObject({
  workflow: z.object({ entry: z.object({ roles: z.array(z.string()) }).optional() }).optional(),
  topology: z.object({ entrypoint: z.string() }),
  roles: z.record(z.string(), z.unknown()),
});

function repositoryFacts(root: string) {
  const raw = probe('gh', ['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef,primaryLanguage,isInOrganization'], root);
  if (!raw) throw new VerbRefusal('Cannot detect GitHub repository; run gh auth login and gh repo view from the target checkout');
  const repo = JSON.parse(raw) as { nameWithOwner: string; defaultBranchRef: { name: string }; primaryLanguage: { name: string } | null; isInOrganization: boolean };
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
export function renderInitialConfig(root: string, workflow?: WorkflowSetup) {
  const facts = repositoryFacts(root);
  const id = facts.nameWithOwner.split('/')[1].toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^[^a-z]+/, 'project-');
  const doc = parseDocument(readFileSync(new URL('../../i247.bootstrap.yaml', import.meta.url), 'utf8'));
  for (const key of ['harnessSmoke', 't3', 'capacitySource']) doc.delete(key);
  const standard = bootstrapSchema.parse(doc.toJS());
  const planning = standard.workflow?.entry?.roles;
  if (planning?.length !== 1) throw new VerbRefusal('Initial configuration requires one explicit workflow entry actor');
  const coordinator = planning[0];
  doc.set('id', id);
  const prefix: string[] = [];
  const retained = ['ci', 'delivery', 'root', 'tasks', 'priorities', 'language', 'findingClasses', 'verification', 'githubReadiness', 'context', 'policy', 'decisions', 'workflow'];
  for (const key of Object.keys(standard)) if (!retained.includes(key) && !['version', 'id', 'profiles', 'roles', 'topology', 'state'].includes(key)) doc.deleteIn([...prefix, key]);
  doc.setIn([...prefix, 'root'], '.');
  if (facts.isInOrganization === false) doc.setIn(['tasks', 'driver'], 'labels');
  doc.setIn([...prefix, 'context'], existsSync(join(root, 'README.md')) ? { entry: 'README.md' } : {});
  doc.setIn([...prefix, 'githubReadiness', 'repository'], facts.nameWithOwner);
  doc.setIn([...prefix, 'githubReadiness', 'bodyWriter'], facts.login);
  doc.setIn([...prefix, 'githubReadiness', 'requiredChecks'], facts.jobs);
  doc.setIn([...prefix, 'githubReadiness', 'ciSource'], { repository: facts.nameWithOwner, workflow: facts.workflow, requiredJobs: facts.jobs });
  if (workflow) {
    doc.delete('workflow');
    configureWorkflowAcceptance(doc, coordinator);
    doc.set('t3', {
      environmentId: workflow.environmentId,
      management: {
        ref: 'i247-management',
        params: { project: workflow.project, supervisorWaitMs: 300000, coordinatorWaitMs: 120000 },
      },
    });
  } else {
    configureSchedules(doc, facts.nameWithOwner, standard.topology.entrypoint, coordinator);
  }
  for (const role of Object.keys(standard.roles)) doc.deleteIn(['roles', role, 'context']);
  doc.commentBefore = ` Generated for ${facts.nameWithOwner}; default branch: ${facts.defaultBranchRef.name}; source language: ${facts.primaryLanguage?.name ?? 'unknown'}.\n Artifact language defaults to en; edit language and provider profiles for your team.\n Review detected CI job names and the manual CI identity contract before bootstrap.\n No delivery authority or actual T3 thread identity is inferred.`;
  parseConfig(doc.toJS(), root);
  return { id, text: String(doc) };
}

function configureWorkflowAcceptance(doc: ReturnType<typeof parseDocument>, coordinator: string) {
  const role = 'product-acceptance';
  doc.setIn(['roles', role], { profile: 'decision', permissions: ['github.decision', 'acceptance.record'] });
  doc.setIn(['topology', 'actors', role], { placement: 'delegate', parent: coordinator });
  doc.setIn(['githubReadiness', 'decisions', 'acceptance'], {
    roles: [role], criterion: 'TASK-ACCEPTANCE', marker: 'Acceptance',
    verdicts: { positive: 'accept', negative: 'reject' }, required: 'all', guidance: 'product', carryOverOnBaseMerge: false,
  });
  doc.addIn(['githubReadiness', 'taskDefaults', 'outcomes'], {
    id: 'TASK-ACCEPTANCE', meaning: 'Independent product acceptance for the exact candidate',
    source: 'decision', next: 'The assigned acceptor checks the approved issue criteria', requiredForDelivery: true,
  });
}

function configureSchedules(doc: ReturnType<typeof parseDocument>, repository: string, supervisor: string, coordinator: string) {
  const interval = { kind: 'interval', intervalSeconds: 300 };
  const tick = (role: string, action: string) => ({
    backend: 't3', owner: role, audience: [role], timing: interval,
    contents: { kind: 'prompt', prompt: `Run one i247 ${role} pass for ${repository}. Read the role briefing from the project checkout and use the current handover and new events. ${action} If no action is ready, end the turn.` },
  });
  doc.setIn(['scheduling'], { command: ['t3'], threads: {}, schedules: {
    [`${supervisor}-tick`]: tick(supervisor, 'Resolve actionable blockers and report material changes to the owner.'),
    [`${coordinator}-tick`]: tick(coordinator, 'Advance ready assignments, reviews and delivery within approved scope.'),
    flow: { backend: 'i247', owner: coordinator, timing: interval, audience: [coordinator], contents: { kind: 'sensors', sensors: ['flow'], condition: 'threshold' } },
  } });
  doc.setIn(['sensors'], { flow: { audience: [coordinator], thresholds: [{ path: 'readyWaiting', above: 0 }] } });
}

function workflowSetup(values: CliContext['values']): WorkflowSetup | undefined {
  const project = values['t3-project'];
  const environmentId = values['t3-environment'];
  if (project === undefined && environmentId === undefined) return;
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
