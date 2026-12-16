import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../../scripts/build/launcher-state.mjs';
import { releaseCiWriter } from './ci-writer.ts';
import { dispatchReleaseCi, releaseCiPlan } from './ci.ts';

const { I247_RELEASE_PR: pr, I247_RELEASE_DRY_RUN: dryRun, I247_RELEASE_RUNTIME: runtime,
  I247_RELEASE_HEAD: head, I247_RELEASE_BASE: base, I247_RELEASE_MERGE: merge } = process.env;

if (!runtime || !pr || (dryRun !== '0' && dryRun !== '1')) {
  throw new Error('Set RELEASE_PR, RUNTIME and DRY_RUN=1 (preview) or DRY_RUN=0 (dispatch)');
}
const writer = releaseCiWriter(runtime);
const [, , mode] = process.argv;
const jsonIndent = 2;
if (dryRun === '1') {
  console.log(JSON.stringify({ ...releaseCiPlan(pr), writer }, null, jsonIndent));
} else if (mode !== '--writer') {
  console.log(run(dirname(writer.entry), process.execPath, ['--experimental-strip-types', writer.entry, '--writer'], { timeout: 300000, stdio: ['ignore', 'pipe', 'inherit'] }).trim());
} else {
  if (writer.entry !== fileURLToPath(import.meta.url)) throw new Error('Verified release CI writer changed; preview again');
  const plan = releaseCiPlan(pr);
  dispatchReleaseCi(plan, [head, base, merge]);
  console.log(JSON.stringify({ ...plan, writer, dispatched: true }, null, jsonIndent));
}
