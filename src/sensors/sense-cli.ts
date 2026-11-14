import { loadConfig } from '../config/config-file.js';
import { requireCliOptions, type CliContext } from '../cli/cli-input.js';
import { sense, renderSense } from './sense.js';

export async function showSense(context: CliContext) {
  const values = requireCliOptions(context, ['config', 'project'], ['config', 'project', 'sensor', 'role', 'format', 'quiet'], 'sense requires config and project');
  const result = await sense(loadConfig(values.config), values.project, values.sensor as string | undefined, values.role);
  context.output(result, () => renderSense(result));
}
