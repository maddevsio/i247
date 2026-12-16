import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { isReleaseTag, repository } from '../release/version.js';
import { commandPhase } from '../platform/command-progress.js';
import { runtimeCommand } from './verified-runtime.js';
import { invokeInstaller, updatePackage } from './package-runtime.js';

import { archiveDigest, fullSourceSha } from './package-pins.js';
const installer = 'install-i247.sh';
const archive = 'i247.tgz';
const api = `https://api.github.com/repos/${repository}`;
const releases = `https://github.com/${repository}/releases`;
const pageSize = 100;
const releaseEntry = z.object({
  tag_name: z.string(), draft: z.boolean(), body: z.string().nullable(),
  assets: z.array(z.object({ name: z.string() })),
});
const releasePage = z.array(releaseEntry);
const manifest = z.object({
  version: z.string(), sha: z.string().regex(fullSourceSha),
  sha256: z.string().regex(archiveDigest), artifact: z.literal(archive),
  installer: z.object({ protocol: z.number(), sha256: z.string().regex(archiveDigest) }).optional(),
});
const tagRef = z.object({ object: z.object({ type: z.literal('commit'), sha: z.string() }) });

function fetchRelease(url: string, options: string[] = []): string {
  return runtimeCommand('curl', ['--disable', '--fail', '--silent', '--show-error', '--location',
    '--proto', '=https', '--proto-redir', '=https', '--max-time', '120', ...options, url], process.cwd(), process.env);
}

function releaseTag(selector: string): string {
  if (fullSourceSha.test(selector)) return '';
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
  if (!release) throw new Error(`No published i247 package for ${selector}; use --ref with a full SHA to build from source`);
  return release;
}

function pinnedRelease(release: z.infer<typeof releaseEntry>, selector: string) {
  const { tag_name: tag, body } = release;
  if (release.draft || !isReleaseTag(tag)
    || ![archive, `${archive}.sha256`, 'release.json'].every(name => release.assets.some(asset => asset.name === name))) {
    throw new Error(`No published i247 package for ${selector}; use --ref with a full SHA to build from source`);
  }
  const releaseNotes = `${releases}/tag/${tag}`;
  const download = `${releases}/download/${tag}`;
  const pin = manifest.parse(JSON.parse(fetchRelease(`${download}/release.json`)));
  const sha = releaseTagSha(tag);
  if (`v${pin.version}` !== tag || body?.split('\n')[0] !== `Source SHA: ${pin.sha}`
    || sha !== pin.sha) {
    throw new Error(`Published i247 release identity mismatch for ${selector}`);
  }
  return { tag, download, pin, releaseNotes };
}

export function releaseTagSha(tag: string) {
  return tagRef.parse(JSON.parse(fetchRelease(`${api}/git/ref/tags/${tag}`))).object.sha;
}

export function latestPublishedRelease() {
  const release = releaseEntry.parse(JSON.parse(fetchRelease(`${api}/releases/latest`)));
  const { pin, releaseNotes } = pinnedRelease(release, 'latest');
  return { sha: pin.sha, version: pin.version, releaseNotes };
}

export function updatePublishedPackage(root: string, config: string, selector: string,
  identity: { sha?: string; version?: string; releaseNotes?: string }, log: (line: string) => void) {
  const requestedTag = releaseTag(selector);
  commandPhase('resolve published package');
  const { tag, download, pin, releaseNotes } = pinnedRelease(findRelease(selector, requestedTag), selector);
  Object.assign(identity, { sha: pin.sha, version: pin.version, releaseNotes });
  log(`Published i247 ${tag} (${pin.sha}): ${releaseNotes}`);
  const scratch = mkdtempSync(join(tmpdir(), 'i247-published-'));
  try {
    if (pin.installer) {
      if (pin.installer.protocol !== 1) throw new Error(`Unsupported i247 installer protocol: ${pin.installer.protocol}`);
      const script = join(scratch, installer);
      commandPhase('download verified release installer');
      fetchRelease(`${download}/${installer}`, ['--output', script]);
      if (createHash('sha256').update(readFileSync(script)).digest('hex') !== pin.installer.sha256) {
        throw new Error(`Published i247 installer digest mismatch for ${tag}`);
      }
      return invokeInstaller('bash', [script, '--protocol', '1', resolve(root), resolve(config), pin.version, pin.sha],
        process.cwd(), process.env, pin, runtimeCommand);
    }
    if (fetchRelease(`${download}/${archive}.sha256`) !== `${pin.sha256}  ${archive}\n`) {
      throw new Error(`Published i247 checksum does not match release.json for ${tag}`);
    }
    const artifact = join(scratch, archive);
    commandPhase('download published package');
    fetchRelease(`${download}/${archive}`, ['--output', artifact]);
    return updatePackage(root, config, { artifact, sha: pin.sha, digest: pin.sha256, version: pin.version }, log);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
