import { coreStore } from '../config/state/core-store.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { loadConfig } from '../config/config-file.js';
import { commandRegistrations } from '../commands/registry.js';
import { requireReleasedWriter } from '../task/writer-release.js';

import type { FactoryConfig } from '../config/config.js';
import type { CliContext } from './cli-input.js';

export function admitCliWriter(context: CliContext) {
  const { command, values } = context;
  if ((command === 'github-call' || commandRegistrations.some(entry => entry.name === command && entry.releasedWriter)) && values.config && values.project) {
    const config = loadConfig(values.config);
    const settings = config?.githubReadiness;
    if (settings) requireReleasedWriter(settings.testFixture, values.config, values.project);
    invalidateStoppedBoundary(config, command);
    return settings ? config : undefined;
  }
}

function invalidateStoppedBoundary(config: FactoryConfig, command: string) {
  if (!['github-call', 'task-start', 'task-assign', 'deliver', 'deliver-queue', 'ci-dispatch', 'task-new', 'task-edit'].includes(command)) return;
  const store = coreStore(config), core = store.read();
  if (!core) return;
  if (core.stop?.active) throw new VerbRefusal(`OWNER STOP active: ${core.stop.source}; record explicit OWNER resume before starting more work`);
  if (core.lifecycle !== 'initialized' || core.recovery.hold) throw new VerbRefusal('Installation recovery/initialization requires explicit OWNER resume before new work; no process was restarted');
  store.update((current, save) => {
    current!.recovery = { ...current!.recovery, status: 'unknown', source: `External work invocation ${command}; reconcile its actual outcome before destructive maintenance`, at: null };
    save(current!);
  });
}
