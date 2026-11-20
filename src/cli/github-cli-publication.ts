import { prettyJson } from '../output/json.js';
import { readFileSync } from 'node:fs';
import * as checkOutput from '../output/pr-check.js';
import * as publicationOutput from '../output/pr-status-update.js';
import * as deliveryOutput from '../output/task-deliver.js';
import { writePrStateLabel } from '../pr/pr-state-label.js';
import { prCheck, publishReadiness } from '../pr/pr-status.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import type { GithubCliContext } from './github-cli-context.js';

export function checkGithubCandidate(command: string, context: GithubCliContext, selector: string, values: Record<string, string | undefined>, write: (value: string) => void) {
  const { settings } = context;

  const result = prCheck(settings, Number(selector), values.sha, undefined, { role: values.role!, sessionId: values.session! });
  writePrStateLabel(settings, Number(selector), result.stateLabel);
  if (values.format === 'json') write(`${prettyJson(result)}\n`);
  else write(command === 'task-deliver' ? deliveryOutput.renderDelivery(result) : checkOutput.renderCheck(result));
  if (!result.ready) throw new VerbRefusal('Delivery blocked; publication is separate from candidate readiness');
}

export function publishGithubReadiness(context: GithubCliContext, selector: string, values: Record<string, string | undefined>, write: (value: string) => void) {
  const { settings } = context;

  const prose = values['prose-file'] === undefined ? undefined : { text: readFileSync(values['prose-file'], 'utf8'), expectedBodyHash: values['expected-body-hash']! };
  const result = publishReadiness(settings, Number(selector), undefined, prose, { role: values.role!, sessionId: values.session! });
  write(values.format === 'json' ? `${prettyJson(result)}\n` : publicationOutput.renderPublication(result));
}
