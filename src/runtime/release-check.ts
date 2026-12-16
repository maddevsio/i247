import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isReleaseTag, newerRelease } from '../release/version.js';
import { fullSourceSha } from './package-pins.js';
import { packageIdentity } from './package-provenance.js';
import { latestPublishedRelease, releaseTagSha } from './published-package.js';

type RuntimeIdentity = { version: string; sha: string };
type ReleaseIdentity = RuntimeIdentity & { releaseNotes: string };

function activeIdentity(root: string): (RuntimeIdentity & { origin?: unknown }) | null {
  let current: string;
  try { current = realpathSync(join(root, 'current')); }
  catch { return null; }
  try { return packageIdentity(current); }
  catch {
    try {
      const { sha } = JSON.parse(readFileSync(join(current, '.verified-runtime.json'), 'utf8')) as { sha?: unknown };
      const { version } = JSON.parse(readFileSync(join(current, 'package.json'), 'utf8')) as { version?: unknown };
      if (typeof version === 'string' && typeof sha === 'string' && fullSourceSha.test(sha)) {
        return { version, sha, origin: existsSync(join(current, '.git')) ? 'source' : 'unknown' };
      }
    } catch { /* The check can still report available release metadata. */ }
    return null;
  }
}

export function checkRelease(root: string) {
  const identity = activeIdentity(root);
  const active = identity && { version: identity.version, sha: identity.sha };
  let latest: ReleaseIdentity | null = null;
  try {
    latest = latestPublishedRelease();
    if (identity?.origin === 'source') {
      return unknown(active, latest, 'Active installation is a source build and has no comparable published release identity');
    }
    if (!active || !isReleaseTag(`v${active.version}`)) return unknown(active, latest, 'Active installation has no comparable release identity');
    const publishedSha = active.version === latest.version ? latest.sha : releaseTagSha(`v${active.version}`);
    if (active.sha !== publishedSha) return unknown(active, latest, 'Active source SHA does not match its published version');
    const status = newerRelease(latest.version, active.version) ? 'update-available' : 'up-to-date';
    return { status, active, latest } as const;
  } catch (error) {
    return unknown(active, latest, (error as Error).message);
  }
}

function unknown(active: RuntimeIdentity | null, latest: ReleaseIdentity | null, reason: string) {
  return { status: 'unknown', active, latest, reason } as const;
}
