import { coreStore } from '../config/state/core-store.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { loadConfig } from '../config/config-file.js';
import { commandRegistrations } from '../commands/registry.js';
import { requireReleasedWriter } from '../task/writer-release.js';

import type { CliContext } from './cli-input.js';

export function admitCliWriter(context: CliContext) {
  const { command, values } = context;
  if ((command === 'github-call' || commandRegistrations.some(entry => entry.name === command && entry.releasedWriter)) && values.config && values.project) {
    const config = loadConfig(values.config);
    const settings = config?.githubReadiness;
    if (settings) requireReleasedWriter(settings.testFixture, values.config, values.project);
    const core = coreStore(config).read();
    const work = ['github-call', 'task-start', 'task-assign', 'deliver', 'deliver-queue', 'ci-dispatch', 'task-new', 'task-edit'].includes(command);
    if (work && core?.stop?.active) throw new VerbRefusal(`OWNER STOP active: ${core.stop.source}; record explicit OWNER resume before starting more work`);
    if (work && core && (core.lifecycle !== 'initialized' || core.recovery.hold)) throw new VerbRefusal('Installation recovery/initialization requires explicit OWNER resume before new work; no process was restarted');
    if (work && core) coreStore(config).update((current, save) => {
      current!.recovery = { ...current!.recovery, status: 'unknown', source: `External work invocation ${command}; reconcile its actual outcome before destructive maintenance`, at: null };
      save(current!);
    });
    return settings ? config : undefined;
  }
}
