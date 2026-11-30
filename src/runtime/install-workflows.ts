import { constants, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** Retain prior versions while T3 runs may still reference them. */
export function installWorkflows(root: string, t3Home = process.env.T3CODE_HOME || join(homedir(), '.t3')) {
  const directory = join(t3Home, 'workflows');
  for (const path of ['v9/shared.ts', 'v12/task.ts', 'task-implementation/task.ts', 'v20/roles.ts', 'coordinator-flow.ts', 'v17/notification.ts']) installFile(join(root, 'workflows', path), join(directory, path));
  installFile(join(root, 'workflows', 'task-implementation.ts'), join(directory, 'i247-task-implementation.1.ts'));
  installFile(join(root, 'workflows', 'observe-host.ts'), join(directory, 'i247-observe-host.6.ts'));
  installFile(join(root, 'workflows', 'retry-acceptance.ts'), join(directory, 'i247-retry-acceptance.4.ts'));
  return installFile(join(root, 'workflows', 'management.ts'), join(directory, 'i247-management.24.ts'));
}

function installFile(source: string, target: string) {
  mkdirSync(dirname(target), { recursive: true });
  if (!existsSync(target)) {
    copyFileSync(source, target, constants.COPYFILE_EXCL);
  } else if (!readFileSync(target).equals(readFileSync(source))) {
    throw new Error(`Installed workflow differs at ${target}. Publish changes as a new workflow version.`);
  }
  return target;
}
