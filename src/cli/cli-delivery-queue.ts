import { loadConfig } from '../config/config-file.js';
import * as deliveryQueue from '../delivery/deliver-queue.js';

import { requireCliOptions, type CliContext } from './cli-input.js';

export function deliverCliQueue(context: CliContext) {
  const values = requireCliOptions(context, ['config', 'project', 'role', 'session'], ['config', 'project', 'role', 'session', 'format', 'max'], 'deliver-queue requires config, project, coordinator role, session and optional max only');
  const { output } = context;
  const result = deliveryQueue.deliverQueue(loadConfig(values.config), values.project, { role: values.role, sessionId: values.session }, values.max === undefined ? undefined : Number(values.max));
  return result.then(snapshot => {
    output(snapshot, () => deliveryQueue.renderDeliveryQueue(snapshot));
    if (snapshot.entries.some(entry => entry.next.startsWith('Delivery blocked by priority:'))) process.exitCode = 2;
  });

}
