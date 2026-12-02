import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';

const revision = 46;
const definitions = ['observe-host', 'retry-acceptance', 'management'];

/** Retain prior versions while T3 runs may still reference them. */
export function installWorkflows(root: string, t3Home = process.env.T3CODE_HOME || join(homedir(), '.t3')) {
  const version = `v${revision}`;
  const release = join(root, 'workflows', version);
  const installed = join(t3Home, 'workflows');
  const files: Record<string, string> = {};
  let alreadyMounted = false;
  for (const file of readdirSync(release, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const source = join(file.parentPath, file.name);
    mount(join(version, relative(release, source)), readFileSync(source));
  }
  // T3 discovers definitions from the top-level filenames.
  const entries = definitions.map(name => mount(`i247-${name}.${revision}.ts`,
    Buffer.from(`export { default } from './${version}/${name}.ts';\n`)));
  if (!alreadyMounted) {
    installFile(Buffer.from(JSON.stringify({ version: revision, files }) + '\n'),
      join(installed, version, '.i247-install.json'));
  }
  return entries.at(-1)!;

  function mount(path: string, contents: Buffer) {
    const target = join(installed, path);
    if (existsSync(target)) alreadyMounted = true;
    installFile(contents, target);
    files[path] = createHash('sha256').update(contents).digest('hex');
    return target;
  }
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
