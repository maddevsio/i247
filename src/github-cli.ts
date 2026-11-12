import { downloadAttachments } from './task-attachments.js';
import { writePrStateLabel } from './pr-state-label.js';
import { admitPublicationWriter } from './publication-state.js';
import { authorize } from './authorization.js';
import { VerbRefusal } from './verb-refusal.js';
import { taskCandidate } from './task-candidate.js';
import * as publicationOutput from './output/pr-status-update.js';
import * as deliveryOutput from './output/task-deliver.js';
import * as checkOutput from './output/pr-check.js';
import * as prOutput from './output/pr-status.js';
import * as taskOutput from './output/task-status.js';
import { readFileSync } from 'node:fs';
import { loadConfig } from './config-file.js';
import { observePr, readinessForIssue } from './pr-observation.js';
import { prStatus, publishReadiness, prCheck, observeCi } from './pr-status.js';
import { projectTaskStatus } from './task-status.js';

/** Public projections, publisher and delivery gate share explicit issue and shared task criteria. */
export function runGithubCommand(command: string, values: Record<string, string | undefined>, positionals: string[], write: (value: string) => void): void | Promise<void> {
  const task = command === 'task-status';
  const gate = command === 'pr-check' || command === 'task-deliver';
  const publishing = gate || command === 'pr-status-update';
  if (publishing && (!values.role?.trim() || !values.session?.trim())) {
    throw new VerbRefusal(`Run make ${command} PROJECT=${values.project || '<project>'} ROLE=<role> SESSION=<thread> PR=${values.pr || '<pr>'} ISSUE=${values.issue || '<issue>'}${gate ? ' SHA=<full-sha>' : ''}`);
  }
  const selector = task ? values.issue : values.pr;
  const allowed = ['config', 'project', 'format', 'issue', ...(publishing ? ['role', 'session'] : []), ...(task ? ['attachments'] : ['pr']), ...(gate ? ['sha'] : command === 'pr-status-update' ? ['prose-file', 'expected-body-hash'] : [])];
  if (!values.config || !values.project || !selector || !/^[1-9][0-9]*$/.test(selector) || !Number.isSafeInteger(Number(selector)) || positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key))) throw new VerbRefusal('GitHub status requires config, project and positive issue/PR number; no database or extra arguments');
  if (values.issue !== undefined && (!/^[1-9][0-9]*$/.test(values.issue) || !Number.isSafeInteger(Number(values.issue)))) throw new VerbRefusal('Issue must be a positive safe integer');
  if (!values.issue) throw new VerbRefusal('GitHub commands require explicit ISSUE=N');
  if ((values['prose-file'] === undefined) !== (values['expected-body-hash'] === undefined)) throw new VerbRefusal('Prose cleanup requires both prose-file and expected-body-hash');
  if (values['expected-body-hash'] !== undefined && !/^[a-f0-9]{64}$/.test(values['expected-body-hash'])) throw new VerbRefusal('Expected body hash must be full SHA-256');
  if (command === 'task-deliver' && (!values.sha || !/^[a-f0-9]{40}$/.test(values.sha))) throw new VerbRefusal('Guarded delivery requires exact full SHA');
  const config = loadConfig(values.config);
  if (publishing) authorize(config, { role: values.role!, sessionId: values.session! }, 'github.update');
  const project = Object.hasOwn(config.projects, values.project) ? config.projects[values.project] : undefined;
  if (!project?.githubReadiness) throw new VerbRefusal('Project has no configured GitHub readiness contract');
  const settings = readinessForIssue({ ...project.githubReadiness, root: project.root, policy: project.policy }, Number(values.issue));
  if (publishing) admitPublicationWriter(settings, { role: values.role!, sessionId: values.session! });
  if (task) {
    const { images, ...observed } = projectTaskStatus(settings, Number(selector), undefined, true);
    const status = taskCandidate(settings, observed);
    status.next = status.next.replace('PROJECT=<project>', `PROJECT=${values.project}`);
    const finish = (attachments: Awaited<ReturnType<typeof downloadAttachments>>) => {
      write(values.format === 'json' ? `${JSON.stringify({ ...status, attachments }, null, 2)}\n` : taskOutput.renderTask(status, { project: values.project!, config: values.config!, ...(config.t3 ? { environmentId: config.t3.environmentId } : {}) }, status.ci).replace('\nnext:', () => `\nattachments: ${attachments.count}\n${attachments.files.map(file => `${file.path} · ${file.source}\n`).join('')}next:`));
    };
    if (values.attachments !== undefined) return downloadAttachments(images!, values.attachments).then(finish);
    finish({ count: images!.length, files: [] });
  } else if (gate) {
    const result = prCheck(settings, Number(selector), values.sha, undefined, { role: values.role!, sessionId: values.session! });
    writePrStateLabel(settings, Number(selector), result.stateLabel);
    write(values.format === 'json' ? `${JSON.stringify(result, null, 2)}\n` : command === 'task-deliver' ? deliveryOutput.renderDelivery(result) : checkOutput.renderCheck(result));
    if (!result.ready) throw new VerbRefusal('Delivery blocked; publication is separate from candidate readiness');
  } else if (command === 'pr-status-update') {
    const prose = values['prose-file'] === undefined ? undefined : { text: readFileSync(values['prose-file'], 'utf8'), expectedBodyHash: values['expected-body-hash']! };
    const result = publishReadiness(settings, Number(selector), undefined, prose, { role: values.role!, sessionId: values.session! });
    write(values.format === 'json' ? `${JSON.stringify(result, null, 2)}\n` : publicationOutput.renderPublication(result));
  } else {
    const facts = observePr(settings, Number(selector));
    const status = prStatus(settings, facts, observeCi(settings, facts));
    if (status.stateLabel) status.stateLabel.fix = status.stateLabel.fix.replace('PROJECT=<project>', `PROJECT=${values.project}`).replace('ROLE=<body-writer-role>', `ROLE=${config.topology.coordinator}`);
    write(values.format === 'json' ? `${JSON.stringify(status, null, 2)}\n` : prOutput.renderPr(status, facts.metadata));
  }
}
