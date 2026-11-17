import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { classifyDuplicates } from './duplicate-policy.ts';

export function runDuplicateCheck() {
  const directory = 'dist/code-quality/duplicates';
  const path = `${directory}/jscpd-report.json`;
  try {
    rmSync(path, { force: true });
    rmSync(`${directory}/classification.json`, { force: true });
    const observed = spawnSync('node_modules/.bin/jscpd', ['--config', '.jscpd.json', '--output', directory, '--exit-code', '1', '--fail-on-empty'], { stdio: 'inherit' });
    if (observed.error || (observed.status !== 0 && observed.status !== 1)) throw new Error('Duplicate scanner did not complete');
    const assessment = classifyDuplicates(JSON.parse(readFileSync(path, 'utf8')));
    if (observed.status === 1 && assessment.raw === 0) throw new Error('Scanner failed without duplicate findings');
    writeFileSync(`${directory}/classification.json`, JSON.stringify(assessment, null, 2));
    console.log(`Duplicates: ${assessment.raw} raw, ${assessment.ignored} static-import-only, ${assessment.blocking} blocking`);
    if (assessment.blocking) process.exitCode = 1;
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
