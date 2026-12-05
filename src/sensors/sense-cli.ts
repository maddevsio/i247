import { renderSensorDiagnostics, type SensorDiagnostic } from './sensor-diagnostics.js';
import { loadConfig } from '../config/config-file.js';
import { requireCliOptions, type CliContext } from '../cli/cli-input.js';
import { presentConflicts } from './conflicts.js';
import { sense, renderSense } from './sense.js';

export async function showSense(context: CliContext) {
  const values = requireCliOptions(context, ['config', 'project'], ['config', 'project', 'sensor', 'role', 'format', 'quiet', 'diagnostics'], 'sense requires config and project');
  const config = loadConfig(values.config);
  const entries = new Map<string, SensorDiagnostic>();
  const result = await sense(config, values.project, values.sensor as string | undefined, values.role,
    values.diagnostics ? { bounded: true, readOnly: true, diagnostics: entry => { entries.set(entry.id, entry); } } : undefined);
  const diagnostics = result.sensors.flatMap(sensor => {
    const entry = entries.get(sensor.id);
    return entry ? [entry] : [];
  });
  const language = (values.role && config.roles[values.role]?.language) || config.language;
  const sensors = result.sensors.map(sensor => {
    const presented = sensor.id === 'conflicts' && !config.sensors?.conflicts?.command ? presentConflicts(sensor.data) : undefined;
    return presented ? { ...sensor, data: presented } : sensor;
  });
  context.output({ ...result, sensors, ...(values.diagnostics ? { diagnostics } : {}) },
    () => renderSense(result, false, true, language) + renderSensorDiagnostics(diagnostics));
}
