import { loadConfig } from '../config/config-file.js';
import { requireCliOptions, type CliContext } from '../cli/cli-input.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { notify } from './notify.js';

export async function notifyCli(context: CliContext) {
  const values = requireCliOptions(context, ['config', 'project', 'role', 'session', 'text'],
    ['config', 'project', 'role', 'session', 'to', 'text', 'format', 'quiet'], 'notify requires config, project, role, session, to and text');
  if (values.to !== 'owner') throw new VerbRefusal('notify supports --to owner');
  const result = await notify(loadConfig(values.config), values.project, values.role, values.session, values.text);
  context.output(result, () => 'sent · owner\n');
}
