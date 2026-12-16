import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../../scripts/build/launcher-state.mjs';
import { stagePackage } from './package-stage.ts';

const [, , protocol, root, config, sha] = process.argv;
if (protocol !== '1') throw new Error('Unsupported i247 source installer protocol');
const source = process.cwd();
if (run(source, 'git', ['rev-parse', 'HEAD']).trim() !== sha || run(source, 'git', ['status', '--porcelain']).trim()) {
  throw new Error('Source installer requires the clean pinned checkout');
}
const scratch = mkdtempSync(join(tmpdir(), 'i247-source-package-'));
try {
  const artifact = stagePackage(source, scratch, sha, 'source');
  const digest = createHash('sha256').update(readFileSync(artifact)).digest('hex');
  const { version } = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')) as { version: string };
  run(scratch, 'tar', ['-xzf', artifact]);
  const result = run(scratch, process.execPath, [join(scratch, 'package/dist/runtime/package-install-main.js'), artifact, sha, digest, version, root, config], { stdio: ['ignore', 'pipe', 'inherit'] });
  process.stdout.write(result);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
