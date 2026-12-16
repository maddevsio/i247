import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** @param {string} root */
function readVersion(root) {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const checkout = existsSync(join(root, '.git'));
  const stamp = checkout
    ? { sha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), origin: 'source' }
    : JSON.parse(readFileSync(join(root, 'dist/release.json'), 'utf8'));
  if (!/^[a-f0-9]{40}$/.test(stamp.sha)) throw new Error('Package requires a full source SHA in dist/release.json');
  const origin = ['source', 'release'].includes(stamp.origin) ? stamp.origin : 'unknown';
  return { version, origin, sha: stamp.sha };
}

/** @param {string} root @param {string} [format] */
export function renderVersion(root, format) {
  const facts = readVersion(root);
  return format === 'json'
    ? JSON.stringify(facts, null, 2) + '\n'
    : `i247 ${facts.version} (${facts.origin}, ${facts.sha})\n`;
}
