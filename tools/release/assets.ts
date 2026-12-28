import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const files = ['i247.tgz', 'i247.tgz.sha256', 'release.json', 'install-i247.sh'];

type Metadata = { sha: string; version: string; artifact: string; sha256: string; installer?: { protocol: number; sha256: string } };

export function validateAssets(directory: string, sha: string, version: string) {
  const [archive, checksum, manifest, installer] = files.map(name => readFileSync(join(directory, name)));
  const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const digests = [archive, checksum, manifest, installer].map(hash);
  const metadata = JSON.parse(manifest.toString('utf8')) as Metadata;
  if (metadata.sha !== sha || metadata.version !== version || metadata.artifact !== files[0]
    || metadata.sha256 !== digests[0] || metadata.installer?.protocol !== 1
    || metadata.installer.sha256 !== digests[3] || checksum.toString('utf8') !== `${digests[0]}  ${files[0]}\n`) {
    throw new Error('Release assets do not match the approved revision, version and digest');
  }
  return digests;
}
