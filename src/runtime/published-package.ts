import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { isReleaseTag, repository } from '../release/version.js';
import { commandPhase } from '../platform/command-progress.js';
import { runtimeCommand } from './harness-runtime.js';
import { updatePackage } from './package-runtime.js';

const shaPattern = /^[a-f0-9]{40}$/u;
const archive = 'i247.tgz';
const api = `https://api.github.com/repos/${repository}`;
const releases = `https://github.com/${repository}/releases`;
const pageSize = 100;
const releasePage = z.array(z.object({
  tag_name: z.string(), draft: z.boolean(), body: z.string().nullable(),
  assets: z.array(z.object({ name: z.string() })),
}));
const manifest = z.object({
  version: z.string(), sha: z.string().regex(shaPattern),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u), artifact: z.literal(archive),
});
const tagRef = z.object({ object: z.object({ type: z.literal('commit'), sha: z.string() }) });

function fetchRelease(url: string, options: string[] = []): string {
  return runtimeCommand('curl', ['--disable', '--fail', '--silent', '--show-error', '--location',
    '--proto', '=https', '--proto-redir', '=https', '--max-time', '120', ...options, url], process.cwd(), process.env);
}

function releaseTag(selector: string): string {
  if (shaPattern.test(selector)) return '';
  const tag = selector.startsWith('v') ? selector : `v${selector}`;
  if (!isReleaseTag(tag)) throw new Error('--release requires a stable SemVer version or full lowercase source SHA');
  return tag;
}

function findRelease(selector: string, tag: string) {
  const matches: z.infer<typeof releasePage> = [];
  for (let page = 1; ; page++) {
    const entries = releasePage.parse(JSON.parse(fetchRelease(`${api}/releases?per_page=${pageSize}&page=${page}`)));
    matches.push(...entries.filter(entry => !entry.draft && isReleaseTag(entry.tag_name)
      && (tag ? entry.tag_name === tag : entry.body?.split('\n')[0] === `Source SHA: ${selector}`)));
    if (entries.length < pageSize) break;
  }
  if (matches.length > 1) throw new Error(`Multiple published i247 releases match ${selector}`);
  const [release] = matches;
  if (!release || ![archive, `${archive}.sha256`, 'release.json'].every(name => release.assets.some(asset => asset.name === name))) {
    throw new Error(`No published i247 package for ${selector}; use --ref with a full SHA to build from source`);
  }
  return release;
}

export function updatePublishedPackage(root: string, config: string, selector: string,
  identity: { sha?: string; version?: string; releaseNotes?: string }, log: (line: string) => void) {
  const requestedTag = releaseTag(selector);
  commandPhase('resolve published package');
  const { tag_name: tag, body } = findRelease(selector, requestedTag);
  const releaseNotes = `${releases}/tag/${tag}`;
  const download = `${releases}/download/${tag}`;
  const pin = manifest.parse(JSON.parse(fetchRelease(`${download}/release.json`)));
  const ref = tagRef.parse(JSON.parse(fetchRelease(`${api}/git/ref/tags/${tag}`)));
  if (`v${pin.version}` !== tag || body?.split('\n')[0] !== `Source SHA: ${pin.sha}`
    || ref.object.sha !== pin.sha) {
    throw new Error(`Published i247 release identity mismatch for ${selector}`);
  }
  Object.assign(identity, { sha: pin.sha, version: pin.version, releaseNotes });
  log(`Published i247 ${tag} (${pin.sha}): ${releaseNotes}`);
  if (fetchRelease(`${download}/${archive}.sha256`) !== `${pin.sha256}  ${archive}\n`) {
    throw new Error(`Published i247 checksum does not match release.json for ${tag}`);
  }
  const scratch = mkdtempSync(join(tmpdir(), 'i247-published-'));
  try {
    const artifact = join(scratch, archive);
    commandPhase('download published package');
    fetchRelease(`${download}/${archive}`, ['--output', artifact]);
    return updatePackage(root, config, { artifact, sha: pin.sha, digest: pin.sha256, version: pin.version }, log);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
