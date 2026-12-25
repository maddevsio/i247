import { resolvedRoleProfiles } from '../state/owner-profiles.js';
import { resolveCaller } from '../ade/caller.js';
import { orcaStandaloneProfileProblem } from '../ade/orca/standalone-profile.js';
import { z } from 'zod';
import { parseConfig, type FactoryConfig } from '../config/config.js';
import type { CliContext } from '../cli/input.js';
import { parse, parseDocument } from 'yaml';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { probe } from './process.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const bootstrapSchema = z.looseObject({
  workflow: z.object({ entry: z.object({ roles: z.array(z.string()) }).optional() }).optional(),
  topology: z.object({ entrypoint: z.string() }),
  roles: z.record(z.string(), z.unknown()),
});

function repositoryFacts(root: string) {
  const raw = probe('gh', ['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef,primaryLanguage,isInOrganization'], root);
  if (!raw) throw new VerbRefusal('Cannot detect GitHub repository; run gh auth login and gh repo view from the target checkout');
  const repo = JSON.parse(raw) as { nameWithOwner: string; defaultBranchRef: { name: string } | null; primaryLanguage: { name: string } | null; isInOrganization: boolean };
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
  return { ...repo, defaultBranch: repo.defaultBranchRef?.name ?? 'none observed', login, workflow: filename.split('/').at(-1)!, jobs };
}

export function bootstrapDocument() { return parseDocument(readFileSync(new URL('../../i247.bootstrap.yaml', import.meta.url), 'utf8')); }

/** Render from the maintained example, preserving its field explanations. */
export function renderInitialConfig(root: string, orcaDraft = false) {
  const facts = repositoryFacts(root);
  const id = facts.nameWithOwner.split('/')[1].toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^[^a-z]+/, 'project-');
  const doc = bootstrapDocument();
  for (const key of ['runtimeSmoke', 't3', 'capacitySource']) doc.delete(key);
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
  const interval = { kind: 'interval', intervalSeconds: 300 };
  const tick = (role: string, action: string) => ({
    backend: orcaDraft ? 'ade' : 't3', owner: role, audience: [role], timing: interval,
    contents: { kind: 'prompt', prompt: `Run one i247 ${role} pass for ${facts.nameWithOwner}. Read the role briefing from the project checkout and use the current handover and new events. ${action} If no action is ready, end the turn.` },
  });
  const supervisor = standard.topology.entrypoint;
  doc.setIn([...prefix, 'scheduling'], { command: 'auto', threads: {}, schedules: {
    [`${supervisor}-tick`]: tick(supervisor, 'Resolve actionable blockers and report material changes to the owner.'),
    [`${coordinator}-tick`]: tick(coordinator, 'Advance ready assignments, reviews and delivery within approved scope.'),
    flow: { backend: 'i247', owner: coordinator, timing: interval, audience: [coordinator], contents: { kind: 'sensors', sensors: ['flow'], condition: 'threshold' } },
  } });
  doc.setIn([...prefix, 'sensors'], { flow: { audience: [coordinator], thresholds: [{ path: 'readyWaiting', above: 0 }] } });
  for (const role of Object.keys(standard.roles)) doc.deleteIn(['roles', role, 'context']);
  doc.commentBefore = ` Generated for ${facts.nameWithOwner}; default branch: ${facts.defaultBranch}; source language: ${facts.primaryLanguage?.name ?? 'unknown'}.\n Artifact language defaults to en; edit language and provider profiles for your team.\n Review detected CI job names and the manual CI identity contract before bootstrap.\n No delivery authority or actual T3 thread identity is inferred.`;
  const config = parseConfig(doc.toJS(), root);
  doc.commentBefore += orcaDraftHeader(config, [supervisor, coordinator], orcaDraft);
  return { id, text: String(doc), roleProfiles: resolvedRoleProfiles(config) };
}

function orcaDraftHeader(config: FactoryConfig, roles: string[], orcaDraft: boolean) {
  if (!orcaDraft) return '';
  const problems = roles.map(role => orcaStandaloneProfileProblem(config, role)).filter(Boolean);
  return ['\n Generated for the verified Orca ADE. Role profiles are proposals.', ...problems].join('\n ');
}

export async function runInit({ values, output }: CliContext) {
  if (values.draft && values.defaults) throw new VerbRefusal('Use either --draft or --defaults');
  const path = resolve('i247.yaml');
  if (values.config && resolve(values.config) !== path) throw new VerbRefusal('init writes only the target root i247.yaml; run from the target root without --config');
  if (!values.draft && existsSync(path)) throw new VerbRefusal(`Refusing to overwrite ${path}; inspect it with i247 config check`);
  const generated = renderInitialConfig(process.cwd(), Boolean(values.draft) && resolveCaller().backend === 'orca');
  if (values.draft) {
    const draft = `# Proposed role profiles awaiting explicit OWNER approval before startup.\n# Role profiles: ${JSON.stringify(generated.roleProfiles)}\n${generated.text}`;
    output({ project: generated.id, draft, roleProfiles: generated.roleProfiles, ownerProfileApproval: 'pending' }, () => draft);
    return;
  }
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
