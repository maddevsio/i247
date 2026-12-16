import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import { archiveDigest, fullSourceSha, packageDigest, packageIdentityReceipt } from './package-pins.js';

const manifest = z.object({ name: z.literal('i247'), version: z.string() });
const stamp = z.object({ sha: z.string().regex(fullSourceSha), origin: z.unknown().optional() });
const receiptSchema = stamp.extend({ version: z.string(), digest: z.string().regex(archiveDigest) });

export function packageIdentity(root: string) {
  const { version } = manifest.parse(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')));
  const { sha, origin } = stamp.parse(JSON.parse(readFileSync(join(root, 'dist/release.json'), 'utf8')));
  return { version, sha, origin };
}

/** A local receipt is written by package activation only after archive and launcher verification. */
export function installedPackage(root: string) {
  const receipt = join(root, packageDigest);
  if (!existsSync(receipt)) return null;
  const digest = readFileSync(receipt, 'utf8');
  if (!archiveDigest.test(digest)) return null;
  const { version, sha } = packageIdentity(root);
  const identity = { version, sha };
  const pin = join(root, packageIdentityReceipt);
  // v0.1.0 activation wrote the verified archive digest alone.
  if (!existsSync(pin)) return identity;
  const pinned = receiptSchema.parse(JSON.parse(readFileSync(pin, 'utf8')));
  return pinned.sha === identity.sha && pinned.version === identity.version && pinned.digest === digest ? identity : null;
}
