import { renderSensorDiagnostics, type SensorDiagnostic } from './sensor-diagnostics.js';
import { quotaSelectors, validateCapacityOptions } from '../capacity/source-selection.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { loadConfig } from '../config/file.js';
import { requireCliOptions, type CliContext } from '../cli/input.js';
import { presentConflicts } from './conflicts.js';
import { sense, renderSense } from './sense.js';

export async function showSense(context: CliContext) {
  const values = requireCliOptions(context, ['config', 'project'], ['config', 'project', 'sensor', 'role', 'format', 'quiet', 'diagnostics', 'ade', 'native', 'refresh'], 'sense requires config and project');
  const config = loadConfig(values.config);
  const options = { ade: quotaSelectors.ade.parse(values.ade), native: values.native, refresh: values.refresh };
  validateCapacityOptions(options);
  const selected = Object.values(options).some(Boolean);
  if (selected && values.sensor !== 'capacity') throw new VerbRefusal('Quota options require --sensor capacity');
  const entries = new Map<string, SensorDiagnostic>();
  const diagnosticsCallback = values.diagnostics ? (entry: SensorDiagnostic) => { entries.set(entry.id, entry); } : undefined;
  const result = await sense(config, values.project, values.sensor as string | undefined, values.role,
    selected ? { inline: true, capacity: options, readOnly: Boolean(values.diagnostics), diagnostics: diagnosticsCallback }
      : diagnosticsCallback && { bounded: true, readOnly: true, diagnostics: diagnosticsCallback });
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
