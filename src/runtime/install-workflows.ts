import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';

const revision = 39;
const definitions = ['observe-host', 'retry-acceptance', 'management'];

/** Retain prior versions while T3 runs may still reference them. */
export function installWorkflows(root: string, t3Home = process.env.T3CODE_HOME || join(homedir(), '.t3')) {
  const version = `v${revision}`;
  const release = join(root, 'workflows', version);
  const installed = join(t3Home, 'workflows');
  for (const file of readdirSync(release, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const source = join(file.parentPath, file.name);
    installFile(readFileSync(source), join(installed, version, relative(release, source)));
  }
  // T3 discovers definitions from the top-level filenames.
  const entries = definitions.map(name => installFile(
    Buffer.from(`export { default } from './${version}/${name}.ts';\n`),
    join(installed, `i247-${name}.${revision}.ts`),
  ));
  return entries.at(-1)!;
}

function installFile(contents: Buffer, target: string) {
  mkdirSync(dirname(target), { recursive: true });
  if (!existsSync(target)) {
    writeFileSync(target, contents, { flag: 'wx' });
  } else if (!readFileSync(target).equals(contents)) {
    throw new Error(`Installed workflow differs at ${target}. Publish changes as a new workflow version.`);
  }
  return target;
}
