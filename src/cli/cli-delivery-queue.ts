import { githubNumberSchema } from '../model/github-number.js';
import { deliveryConfigReceipt } from './config-application/receipt.js';
import { loadConfig } from '../config/config-file.js';
import * as deliveryQueue from '../delivery/deliver-queue.js';

import { requireCliOptions, type CliContext } from './cli-input.js';

export function deliverCliQueue(context: CliContext) {
  const values = requireCliOptions(context, ['config', 'project', 'role', 'session'], ['config', 'project', 'role', 'session', 'format', 'max', 'issues', 'quiet'], 'deliver-queue requires config, project, coordinator role, session and optional max and issues');
  const selectedIssues = parseIssueSelection(values.issues);
  const { output } = context;
  const config = loadConfig(values.config);
  let configuration: ReturnType<typeof deliveryConfigReceipt> | undefined;
  const result = deliveryQueue.deliverQueue(config, values.project, { role: values.role, sessionId: values.session }, values.max === undefined ? undefined : Number(values.max), () => { configuration = deliveryConfigReceipt(config, values.project); }, selectedIssues);
  return result.then(snapshot => {
    output({ ...snapshot, configuration }, () => `configuration: ${JSON.stringify(configuration)}\n` + deliveryQueue.renderDeliveryQueue(snapshot));
    if (snapshot.entries.some(entry => entry.next.startsWith('Delivery blocked by priority:'))) process.exitCode = 2;
  });

}

function parseIssueSelection(value: string | undefined) {
  if (value === undefined) return undefined;
  return [...new Set(value.split(',').map(part => githubNumberSchema.parse(Number(part))))];
}
