import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../../scripts/build/launcher-state.mjs';
import { publishedNotes } from './notes.ts';
import { repository } from '../../src/release/version.ts';
import { api, github, pages } from './github.ts';

type Asset = { id: number; name: string; digest?: string | null; state: string; size: number };
type Release = { id: number; body: string | null; tag_name: string; draft: boolean; target_commitish: string; assets: Asset[]; html_url: string };
type Ref = { ref: string; object: { sha: string } };

const files = ['i247.tgz', 'i247.tgz.sha256', 'release.json', 'install-i247.sh'];
const hash = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

function releaseIdentity(release: Release, tag: string, sha: string) {
  if (release.body?.split('\n')[0] !== `Source SHA: ${sha}`) {
    throw new Error(`${tag} already belongs to another release (target ${release.target_commitish})`);
  }
}

function emptyStarter(asset: Asset): boolean {
  return asset.state === 'starter' && asset.size === 0 && asset.digest == null
    && Number.isSafeInteger(asset.id) && asset.id > 0;
}

function clearStarter(release: Release, asset: Asset, tag: string, sha: string) {
  const conflict = `Conflicting draft asset ${asset.name} for ${tag}`;
  if (!emptyStarter(asset)) throw new Error(conflict);
  const current = api<Release>(`releases/${release.id}`);
  if (current.id !== release.id || !current.draft || current.tag_name !== tag || current.target_commitish !== sha) {
    throw new Error(conflict);
  }
  releaseIdentity(current, tag, sha);
  const confirmed = current.assets.find(entry => entry.id === asset.id && entry.name === asset.name);
  if (!confirmed || !emptyStarter(confirmed)) throw new Error(conflict);
  github('api', `repos/${repository}/releases/assets/${confirmed.id}`, '-X', 'DELETE');
}

function uploadAssets(release: Release, tag: string, sha: string, output: string) {
  for (const name of files) {
    const file = join(output, name);
    const current = release.assets.find(asset => asset.name === name);
    if (current && current.digest === `sha256:${hash(file)}`) continue;
    if (current) clearStarter(release, current, tag, sha);
    github('release', 'upload', tag, file, '--repo', repository);
  }
}

const [, , output, sha, version] = process.argv;
const tag = `v${version}`;
const metadata = JSON.parse(readFileSync(join(output, 'release.json'), 'utf8')) as { sha: string; version: string; artifact: string; sha256: string; installer?: { protocol: number; sha256: string } };
const digest = hash(join(output, files[0]));
if (metadata.sha !== sha || metadata.version !== version || metadata.artifact !== files[0] || metadata.sha256 !== digest
  || metadata.installer?.protocol !== 1 || metadata.installer.sha256 !== hash(join(output, files[3]))
  || readFileSync(join(output, files[1]), 'utf8') !== `${digest}  ${files[0]}\n`) {
  throw new Error('Release assets do not match the approved revision, version and digest');
}

const [ref] = api<Ref[]>(`git/matching-refs/tags/${tag}`).filter(item => item.ref === `refs/tags/${tag}`);
if (ref && ref.object.sha !== sha) throw new Error(`Version ${tag} is already tagged at ${ref.object.sha}; expected ${sha}`);
const releases = pages<Release>('releases?per_page=100');
const existing = releases.find(release => release.tag_name === tag);
const duplicate = releases.find(release => release.tag_name !== tag && release.body?.split('\n')[0] === `Source SHA: ${sha}`);
if (duplicate) throw new Error(`Source ${sha} already belongs to ${duplicate.tag_name}`);
if (existing) releaseIdentity(existing, tag, sha);
if (existing && !existing.draft) {
  if (!ref || !files.every(name => existing.assets.some(asset => asset.name === name))) {
    throw new Error(`Published ${tag} is missing its tag or required assets`);
  }
  console.log(existing.html_url);
} else {
  if (!ref) api('git/refs', '-f', `ref=refs/tags/${tag}`, '-f', `sha=${sha}`);
  const notes = run(process.cwd(), 'git', ['show', `${sha}:RELEASE.md`]);
  const draft = existing ?? api<Release>('releases', '-f', `tag_name=${tag}`, '-f', `target_commitish=${sha}`,
    '-f', `name=i247 ${tag}`, '-F', 'draft=true', '-f', `body=${publishedNotes(notes, sha)}`);
  uploadAssets(draft, tag, sha, output);
  console.log(api<Release>(`releases/${draft.id}`, '-X', 'PATCH', '-F', 'draft=false').html_url);
}
