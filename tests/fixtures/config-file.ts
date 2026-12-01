import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from './temp-directory.js';
import { configuration } from './configuration.js';
import { beforeEach, onTestFinished } from 'vitest';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { registerBinding, sessionBindingKey } from '../../src/config/state/bindings.js';
import { resumeOwnerStop } from '../../src/state/state-resume.js';
import type { FactoryConfig } from '../../src/config/config.js';

/** Isolated trusted configuration for mocked GitHub command boundaries. */
export function fixtureConfigFile(options: { taskStartReceipt?: boolean; configure?: (config: FactoryConfig) => void } = {}) {
  const directory = temporaryDirectory('factory-config-');
  const path = join(directory.path, 'config.json');
  const config = configuration();
  options.configure?.(config);
  if (options.taskStartReceipt) config.state.directory = join(directory.path, 'state');
  writeFileSync(path, JSON.stringify(config));
  if (options.taskStartReceipt) beforeEach(() => {
    rmSync(config.state.directory, { recursive: true, force: true });
    writeFileSync(path, JSON.stringify(config));
    const observed = readTrackedConfig(path);
    coreStore(observed).initialize();
    resumeOwnerStop(observed, `owner-resume:${observed.id}`, 'Controlled fixture OWNER instruction');
    const parentRole = observed.topology.actors.implementer.parent!;
    registerBinding(observed, parentRole, 'controlled-parent', 'Controlled host parent receipt');
    registerBinding(observed, sessionBindingKey('implementer', 'builder', '8'), 'builder', 'Controlled host delegate receipt', {
      kind: 'delegate', role: 'implementer', task: '8', parentRole, parentThreadId: 'controlled-parent',
    });
  });
  return { path, remove: directory.remove };
}

export function testConfigFile() {
  const fixture = fixtureConfigFile();
  onTestFinished(fixture.remove);
  return fixture;
}
