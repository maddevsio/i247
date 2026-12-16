import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../../scripts/build/launcher-state.mjs';

import { stagePackage } from '../package/package-stage.ts';

const [, , source, output, sha, version] = process.argv;
const exec = (cmd: string, ...args: string[]) => run(source, cmd, args).trim();

if (exec('git', 'rev-parse', 'HEAD') !== sha
  || (JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')) as { version: string }).version !== version) {
  throw new Error('Package checkout does not match the approved revision and version');
}
if (exec('git', 'status', '--porcelain')) throw new Error('Package requires a clean source checkout');
mkdirSync(output, { recursive: true });
const packed = stagePackage(source, output, sha);
const stamp = JSON.parse(exec('tar', '-xOzf', packed, 'package/dist/release.json')) as { sha: string };
if (stamp.sha !== sha) throw new Error('Built package has the wrong source SHA');
const manifest = JSON.parse(exec('tar', '-xOzf', packed, 'package/package.json')) as { name: string; version: string };
if (manifest.name !== 'i247' || manifest.version !== version) throw new Error('Built package has the wrong name or version');
const artifact = 'i247.tgz';
const archive = join(output, artifact);
renameSync(packed, archive);
const sha256 = createHash('sha256').update(readFileSync(archive)).digest('hex');
writeFileSync(join(output, `${artifact}.sha256`), `${sha256}  ${artifact}\n`);
const installer = 'install-i247.sh';
const template = readFileSync(join(source, 'scripts', installer), 'utf8');
const script = template.replace('@I247_RELEASE_PINS@', `${version} ${sha} ${sha256}`);
writeFileSync(join(output, installer), script, { mode: 0o755 });
const installerPin = { protocol: 1, sha256: createHash('sha256').update(script).digest('hex') };
writeFileSync(join(output, 'release.json'), `${JSON.stringify({ version, sha, artifact, sha256, installer: installerPin })}\n`);
