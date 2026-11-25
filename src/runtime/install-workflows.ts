import { constants, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Retain prior versions while T3 runs may still reference them. */
export function installWorkflows(root: string, t3Home = process.env.T3CODE_HOME || join(homedir(), '.t3')) {
  const directory = join(t3Home, 'workflows');
  const source = join(root, 'workflows', 'management.ts');
  const target = join(directory, 'i247-management.4.ts');
  mkdirSync(directory, { recursive: true });
  if (!existsSync(target)) {
    copyFileSync(source, target, constants.COPYFILE_EXCL);
  } else if (!readFileSync(target).equals(readFileSync(source))) {
    throw new Error(`Installed workflow differs at ${target}. Publish changes as a new workflow version.`);
  }
  return target;
}
