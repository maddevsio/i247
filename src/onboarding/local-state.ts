import { configSchema, type FactoryConfig } from '../config/config.js';
import { inspectIgnore, localPath, queueStatePath, runtimeStateDirectory, runtimeStatePath } from '../config/local-ignore.js';
import { stateLocation, stateSibling } from '../config/state/state-path.js';
import { operationalFilePath } from '../config/operational-store.js';

interface LocalStateEntry {
  root: string;
  path: string;
  status: string;
  pattern?: string;
  tracked?: string[];
}

type LocalConfig = Pick<FactoryConfig, 'root' | 'delivery' | 'operational' | 'state'>;

export function inspectLocalState(path: string, root: string, config: LocalConfig = {
  root, state: configSchema.in.shape.state.parse(undefined), delivery: configSchema.in.shape.delivery.parse(undefined),
}): LocalStateEntry[] {
  const managed = stateLocation(config);
  const runtime = runtimeStatePath(config.root);
  const paths = [
    { root: managed.root, path: managed.directory, directory: true },
    { root: managed.root, path: stateSibling(config, 'snapshot'), directory: true },
    { root: managed.root, path: stateSibling(config, 'recovery-original'), directory: true },
    { root: config.root, path: runtime, directory: true },
  ];
  if (managed.root !== config.root) paths.push({ root: managed.root, path: runtimeStatePath(managed.root), directory: true });
  const queue = queueStatePath(config.root, config.delivery.queue);
  if (localPath(runtime, queue) === undefined) paths.push({ root: config.root, path: queue, directory: true });
  if (config.operational?.driver === 'file') {
    const file = operationalFilePath(path, config.operational.path);
    const local = localPath(config.root, file);
    if (local === undefined || local.startsWith(`${runtimeStateDirectory}/`)) paths.push({ root: config.root, path: file, directory: false });
  }
  return paths.map(entry => {
    const local = localPath(entry.root, entry.path);
    if (local === undefined) return { root: entry.root, path: entry.path, status: 'external' };
    return inspectIgnore(entry.root, local, entry.directory);
  });
}

export function renderLocalState(entries: ReturnType<typeof inspectLocalState>) {
  return entries.map(entry => {
    const guidance = entry.status === 'missing' ? `; suggested ignore pattern: ${entry.pattern}` : '';
    const tracked = entry.tracked ? ` (${entry.tracked.join(', ')})` : '';
    return `Local i247 state: ${entry.path} (${entry.root}) — ${entry.status}${tracked}${guidance}\n`;
  }).join('');
}
