import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';

/** Retain prior versions while T3 runs may still reference them. */
export function installWorkflows(root: string, t3Home = process.env.T3CODE_HOME || join(homedir(), '.t3')) {
  const version = 'v39';
  const release = join(root, 'workflows', version);
  const target = join(t3Home, 'workflows', version);
  const entry = 'management.ts';
  for (const file of readdirSync(release, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const path = join(file.parentPath, file.name);
    if (path !== join(release, entry)) installFile(path, join(target, relative(release, path)));
  }
  return installFile(join(release, entry), join(target, entry));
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
