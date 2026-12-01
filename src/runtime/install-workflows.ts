import { constants, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** Retain prior versions while T3 runs may still reference them. */
export function installWorkflows(root: string, t3Home = process.env.T3CODE_HOME || join(homedir(), '.t3')) {
  const directory = join(t3Home, 'workflows');
  for (const path of ['v9/shared.ts', 'v12/task.ts', 'task-implementation-v7/task.ts', 'management-observation.ts', 'coordinator-flow.ts', 'management-role-pass-v30.ts', 'management-delivery-v29.ts', 'management-queue-v34.ts', 'v17/notification.ts']) installFile(join(root, 'workflows', path), join(directory, path));
  installFile(join(root, 'workflows', 'observe-host.ts'), join(directory, 'i247-observe-host.7.ts'));
  installFile(join(root, 'workflows', 'retry-acceptance.ts'), join(directory, 'i247-retry-acceptance.5.ts'));
  installFile(join(root, 'workflows', 'recover-implementation.ts'), join(directory, 'i247-recover-implementation.1.ts'));
  return installFile(join(root, 'workflows', 'management.ts'), join(directory, 'i247-management.34.ts'));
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
