import { isAbsolute } from 'node:path';
import type { FactoryConfig } from '../../config/config.js';
import { selectedConfigSource } from '../../config/source.js';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { quote } from '../../onboarding/process.js';

export function schedulePrecheck(config: FactoryConfig, id: string, cli: string) {
  const launcher = process.env.I247_INVOKED_LAUNCHER;
  const source = selectedConfigSource(config);
  if (!launcher || !isAbsolute(launcher) || !source) throw new VerbRefusal('Use the installed i247 launcher to configure an Orca precheck');
  const command = [launcher, 'schedule', 'admit', '--config', source, '--id', id].map(quote).join(' ');
  return `ORCA_CLI_COMMAND=${quote(cli)} ${command}`;
}
