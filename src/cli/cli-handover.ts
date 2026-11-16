import { loadConfig } from '../config/config-file.js';
import { handover, renderHandover } from '../bootstrap/handover.js';
import { githubHandoverDriver } from '../bootstrap/handover-github.js';
import { latestHandovers, recordHandover } from '../bootstrap/handover-records.js';
import { requireReleasedWriter } from '../task/writer-release.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { requireCliOptions, type CliContext } from './cli-input.js';

export function showHandover(context: CliContext) {
  const { output } = context;
  const positionals = context.positionals;
  const values = requireCliOptions({ ...context, positionals: positionals.slice(0, 1) }, ['config', 'project', 'role', 'session'], ['config', 'project', 'role', 'session', 'format', 'text', 'inventory'], 'handover requires config, project, role and session');
  const config = loadConfig(values.config);
  if (!Object.hasOwn(config.roles, values.role)) throw new VerbRefusal('handover requires a configured role');
  const project = config.projects[values.project];
  if (!project?.githubReadiness) throw new VerbRefusal('handover requires project GitHub readiness');
  const driver = project.handover ? githubHandoverDriver(project.githubReadiness.repository, project.handover.issue) : null;
  if (positionals[1] === 'record') {
    if (!driver || !values.text?.trim()) throw new VerbRefusal('handover record requires configured handover storage and --text');
    requireReleasedWriter(project.githubReadiness.testFixture, values.config, values.project);
    const result = recordHandover(driver, values.role, values.session, values.text);
    output(result, () => `handover recorded · ${values.project} · ${result.record.role} · ${result.record.recordedAt}\nnext: ${result.next}\n`);
    return;
  }
  if (values.text) throw new VerbRefusal('--text requires handover record');
  const result = { ...handover(config, values.project, values.role, values.session, values.inventory === true), records: driver ? latestHandovers(driver) : [] };
  output(result, () => renderHandover(result) + result.records.map(record => `\n${record.role} · ${record.session} · ${record.recordedAt}\n${record.text}\n`).join(''));
}
