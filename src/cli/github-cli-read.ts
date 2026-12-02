import { t3Environment } from '../config/t3-selectors.js';
import { prettyJson } from '../output/json.js';
import { resolve } from 'node:path';
import { quote } from '../onboarding/process.js';
import * as assignmentIdentity from '../bootstrap/agent-alias.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { decisionsFor } from '../publication/decisions.js';
import { matchedAdrs } from '../adr/project.js';
import * as prOutput from '../pr/render-pr-status.js';
import * as taskOutput from '../task/render-task-status.js';
import { observePr } from '../pr/observation.js';
import { observeCi, prStatus } from '../pr/status.js';
import { downloadAttachments } from '../task/attachments.js';
import { taskCandidate } from '../task/candidate.js';
import { projectTaskStatus } from '../task/status.js';
import { taskStatusStart } from '../task/delegate-start.js';

import type { GithubCliContext, GithubPrHandler } from './github-cli-context.js';

export function showGithubTask(context: GithubCliContext, selector: string, values: Record<string, string | undefined>, write: (value: string) => void) {
  const { config, settings } = context;

  const issue = Number(selector);
  const management = config.t3?.management;
  const workflow = management && (management.params.issue === undefined || management.params.issue === issue) ? { factory: config, path: values.config! } : undefined;
  const { images, workflowCandidate, ...observed } = projectTaskStatus(settings, issue, undefined, true, workflow);
  if (values['next-alias']) {
    const role = values['next-alias'];
    if (!Object.hasOwn(config.roles, role)) throw new VerbRefusal('Unknown assignment role');
    const decision = Object.values(decisionsFor(settings)).some(policy => policy.roles.includes(role));
    if (decision && !observed.assignment?.active) throw new VerbRefusal('Active primary assignment required before decision assignment');
    const alias = assignmentIdentity.nextAssignmentAlias(Number(selector), role, observed, decision, config.roles[role].alias);
    write(values.format === 'json' ? `${JSON.stringify({ alias })}\n` : `${alias}\n`);
    return;
  }
  const candidate = taskCandidate(settings, observed, config, workflowCandidate);
  const start = taskStatusStart(config, candidate);
  const status = { ...candidate, ...(start ? { ...start, executionPhase: start.phase } : {}), adrs: matchedAdrs(config, observed.labels) };
  status.next = status.next.replace('--config <config>', () => `--config ${quote(resolve(values.config!))}`);
  const finish = (attachments: Awaited<ReturnType<typeof downloadAttachments>>) => {
    write(values.format === 'json' ? `${prettyJson({ ...status, attachments })}\n` : taskOutput.renderTask(status, { project: values.project!, config: values.config!, ...(config.t3 ? { environmentId: t3Environment(config)! } : {}) }, status.ci).replace('\nnext:', () => `\nattachments: ${attachments.count}\n${attachments.files.map(file => `${file.path} · ${file.source}\n`).join('')}next:`));
  };
  if (values.attachments !== undefined) return downloadAttachments(images!, values.attachments).then(finish);
  finish({ count: images!.length, files: [] });
}

export const showGithubPr: GithubPrHandler = ({ settings, config }, selector, values, write) => {
  const workflow = config.workflow?.management ? projectTaskStatus(settings, settings.issue, undefined, false, { factory: config, path: values.config! }) : undefined;
  const pr = Number(selector);
  const facts = workflow?.candidatePr === pr ? observePr(settings, pr, undefined, true) : observePr(settings, pr);
  const status = prStatus(settings, facts, observeCi(settings, facts), workflow);
  if (status.stateLabel) status.stateLabel.fix = status.stateLabel.fix.replace('--config <config>', () => `--config ${quote(resolve(values.config!))}`);
  write(values.format === 'json' ? `${prettyJson(status)}\n` : prOutput.renderPr(status, facts.metadata));
};
