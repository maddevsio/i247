import { localBriefing } from '../bootstrap/briefing-mode.js';
import { authorize } from '../config/authorization.js';
import type { CliContext } from '../cli/input.js';
import { loadConfig } from '../config/file.js';
import { withThrottle } from './runtime.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Only commands that consume or project policy collect quota, and only for opted-in projects. */
export function withThrottleCommand<T>(context: CliContext, operation: () => T | Promise<T>): T | Promise<T> {
  const { command, values } = context;
  const commands = ['board', 'briefing', 'capacity', 'task-assign', 'github-call', 'deliver', 'deliver-queue', 'ci-dispatch'];
  if (!commands.includes(command) || !values.config) return operation();
  if (command === 'board' && (!values.project || context.positionals.length !== 1 || Object.keys(values).some(key => !['config', 'project', 'format'].includes(key)))) return operation();
  if (localBriefing(command, values)) return operation();
  const config = loadConfig(values.config);
  if (command === 'briefing' && !config.roles[values.role ?? '']?.permissions.includes('task.assign')) return operation();
  if (command === 'capacity' && directCapacity(context, config)) return operation();
  return withThrottle(config, values.project, operation);
}

function directCapacity({ values }: CliContext, config: ReturnType<typeof loadConfig>) {
  if (!values.role || !values.session) throw new VerbRefusal('capacity requires role and session');
  authorize(config, { role: values.role, sessionId: values.session }, 'capacity.snapshot');
  return values.refresh || values['instance-id'] || values.ade || values.native;
}
