import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { FactoryConfig } from '../config.js';
import { VerbRefusal } from '../../model/verb-refusal.js';

/** Git worktrees share the primary checkout; independent clones remain isolated. */
export function primaryRoot(root: string): string {
  const selected = resolve(root);
  let current = selected;
  for (;;) {
    const marker = resolve(current, '.git');
    const info = lstatSync(marker, { throwIfNoEntry: false });
    if (info?.isDirectory()) return resolve(realpathSync(current), relative(current, selected));
    if (info?.isFile()) {
      const match = /^gitdir: (.+)\r?\n?$/.exec(readFileSync(marker, 'utf8'));
      if (!match) throw new VerbRefusal('Invalid worktree Git metadata; primary installation root unknown');
      const gitDirectory = resolve(current, match[1]);
      const common = readFileSync(resolve(gitDirectory, 'commondir'), 'utf8').trim();
      if (!common) throw new VerbRefusal('Worktree common directory missing; primary installation root unknown');
      return resolve(dirname(realpathSync(resolve(gitDirectory, common))), relative(current, selected));
    }
    const parent = dirname(current);
    if (parent === current) return existsSync(selected) ? realpathSync(selected) : selected;
    current = parent;
  }
}

/** Refuse symlink components, including dangling links, before every filesystem operation. */
export function safePath(path: string): string {
  const absolute = resolve(path);
  let current = absolute;
  for (;;) {
    const info = lstatSync(current, { throwIfNoEntry: false });
    if (info?.isSymbolicLink()) throw new VerbRefusal(`Managed state symlink refused: ${current}`);
    const parent = dirname(current);
    if (parent === current) return absolute;
    current = parent;
  }
}

export function stateLocation(config: Pick<FactoryConfig, 'root' | 'state'>, writing = false) {
  const root = primaryRoot(config.root);
  const directory = safePath(resolve(root, config.state.directory));
  const local = relative(root, directory);
  const ancestor = relative(directory, root);
  if (!ancestor.startsWith('..') && !isAbsolute(ancestor)) throw new VerbRefusal('Managed state cannot be the project root or its ancestor');
  if (!local || local === '..' || local.startsWith(`..${sep}`) && !isAbsolute(config.state.directory)) throw new VerbRefusal('State must be a dedicated directory under the primary root or an explicit absolute external directory');
  if (writing && !local.startsWith('..') && !isAbsolute(local)) {
    const args = ['-C', root, 'check-ignore', '--quiet', '--'];
    const options = { encoding: 'utf8', timeout: 30000 } as const;
    const file = spawnSync('git', [...args, local], options);
    const directoryRule = file.status === 1 && spawnSync('git', [...args, `${local}/`], options).status === 0;
    if (file.status !== 0 && !directoryRule) throw new VerbRefusal(`Managed state directory must be ignored: ${directory}; add its path to .gitignore before initialization`);
  }
  return { root, directory };
}

/** Recovery data is outside active state and follows the same placement/ignore rules. */
export function stateSibling(config: Pick<FactoryConfig, 'root' | 'state'>, suffix: 'snapshot' | 'recovery-original', writing = false) {
  const active = stateLocation(config).directory;
  return stateLocation({ ...config, state: { ...config.state, directory: `${active}.${suffix}` } }, writing).directory;
}
