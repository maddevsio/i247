import { activeManagementConfig } from '../runtime/active-management-policy.js';
import { loadConfig } from '../config/config-file.js';
import { requireCliOptions, type CliContext } from '../cli/cli-input.js';
import { presentConflicts } from './conflicts.js';
import { sense, renderSense } from './sense.js';

export async function showSense(context: CliContext) {
  const values = requireCliOptions(context, ['config', 'project'], ['config', 'project', 'sensor', 'role', 'format', 'quiet'], 'sense requires config and project');
  const { config, revision } = activeManagementConfig(loadConfig(values.config), values.config);
  const result = await sense(config, values.project, values.sensor as string | undefined, values.role);
  const language = (values.role && config.roles[values.role]?.language) || config.language;
  const sensors = result.sensors.map(sensor => {
    const presented = sensor.id === 'conflicts' && !config.sensors?.conflicts?.command ? presentConflicts(sensor.data) : undefined;
    return presented ? { ...sensor, data: presented } : sensor;
  });
  context.output({ ...result, sensors, ...(revision === null ? {} : { policyRevision: revision }) }, () => renderSense(result, false, true, language));
}
