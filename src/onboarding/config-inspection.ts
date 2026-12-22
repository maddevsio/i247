import { configCommandFlag } from '../config/source.js';
import { loadConfig } from '../config/file.js';
import { readTrackedConfig } from '../config/tracked-config.js';
import type { FactoryConfig } from '../config/config.js';
import { OperationalFileLocationRefusal, operationalFilePath } from '../config/operational-store.js';
import { runtimeStateDirectory } from '../config/local-ignore.js';
import { quote } from './process.js';

/** Separate tracked validation from legacy operational-overlay failures. */
export function inspectConfig(path: string) {
  let tracked;
  try { tracked = readTrackedConfig(path); }
  catch (error) {
    return { problem: `Tracked configuration is invalid: ${String(error)}`, next: `i247 config check${configCommandFlag(path)}` };
  }
  try {
    return { config: loadConfig(path), tracked };
  }
  catch (error) {
    const diagnosis = effectiveDiagnosis(tracked, path, error);
    return { tracked, problem: `Effective configuration is invalid or unavailable: ${String(error)}. ${diagnosis.guidance}`,
      next: `i247 diagnostics${configCommandFlag(path)}`, diagnosis: diagnosis.next };
  }
}

function effectiveDiagnosis(config: FactoryConfig, path: string, error: unknown) {
  if (error instanceof OperationalFileLocationRefusal) {
    const guidance = `Operational file ${error.local} must be outside the project or under ignored .state/. Verify the location and Git ignore rule before making changes.`;
    const next = error.local.startsWith(`${runtimeStateDirectory}/`)
      ? `git -C ${quote(config.root)} check-ignore --verbose --no-index -- ${quote(error.local)}` : 'i247 config reference';
    return { guidance, next };
  }
  const store = config.operational;
  if (store?.driver === 'file') {
    const file = operationalFilePath(path, store.path);
    return { guidance: `Inspect ${file}; verify its accessibility and repair the YAML mapping if invalid.`, next: `ls -ld -- ${quote(file)}` };
  }
  const repo = config.githubReadiness?.repository;
  return {
    guidance: 'Inspect the effective configuration and any operational store permissions.',
    next: store && repo ? `gh api ${quote(`repos/${repo}/actions/variables`)} --jq .total_count` : `i247 config show${configCommandFlag(path)}`,
  };
}
