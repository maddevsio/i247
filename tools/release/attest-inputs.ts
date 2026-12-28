import { mkdirSync } from 'node:fs';
import { repository } from '../../src/release/version.ts';
import { files, validateAssets } from './assets.ts';
import { api, github } from './github.ts';

type Tag = { object: { type: string; sha: string } };
type Release = { id: number; draft: boolean; tag_name: string; body: string | null };

const [, , directory, sha, version, releaseId, digests] = process.argv;
if (process.env.GITHUB_SHA !== sha) {
  throw new Error(`Workflow source ${process.env.GITHUB_SHA} differs from checked release source ${sha}`);
}
const tag = `v${version}`;
const ref = api<Tag>(`git/ref/tags/${tag}`);
if (ref.object.type !== 'commit' || ref.object.sha !== sha) {
  throw new Error(`Tag ${tag} does not point directly to checked release source ${sha}`);
}
const release = api<Release>(`releases/tags/${tag}`);
if (String(release.id) !== releaseId || release.draft || release.tag_name !== tag
  || release.body?.split('\n')[0] !== `Source SHA: ${sha}`) {
  throw new Error(`Published release identity for ${tag} differs from this run's publication`);
}

mkdirSync(directory);
github('release', 'download', tag, '--repo', repository, '--dir', directory,
  ...files.flatMap(name => ['--pattern', name]));
if (JSON.stringify(validateAssets(directory, sha, version)) !== digests) {
  throw new Error('Published asset bytes differ from this run’s validated package');
}
