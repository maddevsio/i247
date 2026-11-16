import * as assignmentIdentity from '../bootstrap/agent-alias.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { decisionsFor } from '../publication/decisions.js';
import { matchedAdrs } from '../adr/adr-project.js';
import * as prOutput from '../pr/render-pr-status.js';
import * as taskOutput from '../task/render-task-status.js';
import { observePr } from '../pr/pr-observation.js';
import { observeCi, prStatus } from '../pr/pr-status.js';
import { downloadAttachments } from '../task/task-attachments.js';
import { taskCandidate } from '../task/task-candidate.js';
import { projectTaskStatus } from '../task/task-status.js';

import type { GithubCliContext } from './github-cli-context.js';

export function showGithubTask(context: GithubCliContext, selector: string, values: Record<string, string | undefined>, write: (value: string) => void) {
  const { config, settings } = context;

  const { images, ...observed } = projectTaskStatus(settings, Number(selector), undefined, true);
  if (values['next-alias']) {
    const role = values['next-alias'];
    if (!Object.hasOwn(config.roles, role)) throw new VerbRefusal('Unknown assignment role');
    const decision = Object.values(decisionsFor(settings)).some(policy => policy.roles.includes(role));
    if (decision && !observed.assignment?.active) throw new VerbRefusal('Active primary assignment required before decision assignment');
    const alias = assignmentIdentity.nextAssignmentAlias(Number(selector), role, observed, decision, config.roles[role].alias);
    write(values.format === 'json' ? `${JSON.stringify({ alias })}\n` : `${alias}\n`);
    return;
  }
  const status = { ...taskCandidate(settings, observed, config), adrs: matchedAdrs(config.projects[values.project!], observed.labels) };
  status.next = status.next.replace('--project <project>', `--project ${values.project}`);
  const finish = (attachments: Awaited<ReturnType<typeof downloadAttachments>>) => {
    write(values.format === 'json' ? `${JSON.stringify({ ...status, attachments }, null, 2)}\n` : taskOutput.renderTask(status, { project: values.project!, config: values.config!, ...(config.t3 ? { environmentId: config.t3.environmentId } : {}) }, status.ci).replace('\nnext:', () => `\nattachments: ${attachments.count}\n${attachments.files.map(file => `${file.path} · ${file.source}\n`).join('')}next:`));
  };
  if (values.attachments !== undefined) return downloadAttachments(images!, values.attachments).then(finish);
  finish({ count: images!.length, files: [] });
}

export function showGithubPr(context: GithubCliContext, selector: string, values: Record<string, string | undefined>, write: (value: string) => void) {
  const { config, settings } = context;

  const facts = observePr(settings, Number(selector));
  const status = prStatus(settings, facts, observeCi(settings, facts));
  if (status.stateLabel) status.stateLabel.fix = status.stateLabel.fix.replace('--project <project>', `--project ${values.project}`).replace('--role <body-writer-role>', `--role ${config.topology.coordinator}`);
  write(values.format === 'json' ? `${JSON.stringify(status, null, 2)}\n` : prOutput.renderPr(status, facts.metadata));}
