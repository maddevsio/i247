import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as filesystem from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { VerbRefusal } from './verb-refusal.js';

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const planSchema = z.object({ base: sha, commit: sha }).strict();
const pages = ['docs/reference/configuration.md', 'docs/reference/workflow.md'];

/** Local objects and a flushed plan precede the remote write; retry observes first. */
export function publishDeliveryReferences(root: string | undefined, repository: string, ref: string, head: string) {
  // Only the factory checkout owns this generator; target repositories have no reference step.
  if (!root || !filesystem.existsSync(join(root, 'src/reference-main.ts'))) return;
  const run = (cwd: string, command: string, args: string[]) => execFileSync(command, args, {
    cwd, encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const common = resolve(root, run(root, 'git', ['rev-parse', '--git-common-dir']));
  const key = createHash('sha256').update(JSON.stringify([repository, ref, head])).digest('hex');
  const directory = join(common, 'factory-references', key);
  const checkout = join(directory, 'checkout');
  const path = join(directory, 'plan.json');
  const remote = `https://github.com/${repository}.git`;
  filesystem.mkdirSync(directory, { recursive: true });
  try {
    if (!filesystem.existsSync(checkout)) run(root, 'git', ['clone', '--no-checkout', '--', root, checkout]);
    const git = (args: string[]) => run(checkout, 'git', args);
    git(['check-ref-format', `refs/heads/${ref}`]);
    git(['fetch', '--no-tags', remote, `refs/heads/${ref}`]);
    const live = sha.parse(git(['rev-parse', 'FETCH_HEAD']));
    const plan = filesystem.existsSync(path) ? planSchema.parse(JSON.parse(filesystem.readFileSync(path, 'utf8')))
      : prepareReferences(checkout, live, git, run);
    if (!filesystem.existsSync(path)) filesystem.writeFileSync(path, JSON.stringify(plan), { flag: 'wx', mode: 0o600, flush: true });
    if (git(['rev-list', `${live}..${plan.commit}`]) === '') return;
    if (live !== plan.base) throw new VerbRefusal('Reference base advanced; inspect retained plan before retrying deliver');
    git(['push', `--force-with-lease=refs/heads/${ref}:${plan.base}`, remote, `${plan.commit}:refs/heads/${ref}`]);
    git(['fetch', '--no-tags', remote, `refs/heads/${ref}`]);
    if (git(['rev-list', `FETCH_HEAD..${plan.commit}`]) !== '') throw new Error('Reference push readback failed');
  } catch (error) {
    throw new VerbRefusal(`Reference publication failed or uncertain; inspect ${directory} and explicitly retry the same deliver command`, { cause: error });
  }
}

function prepareReferences(checkout: string, base: string, git: (args: string[]) => string,
  run: (cwd: string, command: string, args: string[]) => string) {
  git(['checkout', '--detach', '--force', base]);
  run(checkout, 'make', ['references']);
  git(['add', '--', ...pages]);
  const changes = git(['diff', '--cached', '--name-only']);
  if (!changes) return { base, commit: base };
  if (changes.split('\n').some(name => !pages.includes(name))) throw new Error('Unexpected staged reference paths');
  git(['-c', 'user.name=Project 24-7 factory', '-c', 'user.email=factory@i247.invalid', 'commit', '-m', 'Regenerate delivered references']);
  return { base, commit: sha.parse(git(['rev-parse', 'HEAD'])) };
}
