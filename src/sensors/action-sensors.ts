import type { CliContext } from '../cli/cli-input.js';
import { readTrackedConfig } from '../config/tracked-config.js';
import { loadConfig } from '../config/config-file.js';
import { sense, renderSense } from './sense.js';

/** Advisory output stays on stderr, preserving structured command results. */
export function withActionSensors<T>(context: CliContext, action: () => T | Promise<T>): T | Promise<T> {
  const { values, command } = context;
  if (!values.config || !values.project) return action();
  let tracked;
  try { tracked = readTrackedConfig(values.config); }
  catch { return action(); }
  if (!Object.values(tracked.projects[values.project]?.sensors ?? {}).some(settings => settings.at?.includes(command))) return action();
  let config;
  try { config = loadConfig(values.config); }
  catch { return action(); }
  const project = values.project;
  const selected = Object.entries(config.projects[project]?.sensors ?? {})
    .filter(([, settings]) => settings.enabled && settings.at?.includes(command));
  if (!selected.length) return action();
  return (async () => {
    for (const [id] of selected) {
      try {
        const report = await sense(config, project, id, values.role);
        for (const line of renderSense(report).trim().split('\n').filter(Boolean)) process.stderr.write(`NOTICE · ${line}\n`);
      } catch { process.stderr.write(`NOTICE · ${id}: unavailable\n`); }
    }
    return action();
  })();
}
