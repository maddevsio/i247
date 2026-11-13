import * as files from 'node:fs';
import { execFileSync } from 'node:child_process';
import { issueWriter } from './finding-authority.js';
import { digest } from './github-requirements.js';
import { requireReleasedWriter } from './writer-release.js';
import { priorityOptions } from './native-priority.js';
import { VerbRefusal } from './verb-refusal.js';

type Values = Record<string, string | boolean | undefined>;

/** Startup identity and release evidence are checked before plan data can select a write. */
export function migrationRequest(values: Values, positionals: string[]) {
  const allowed = ['config', 'project', 'role', 'session', 'plan', 'digest', 'apply', 'rollback', 'format'];
  if (positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key)) || ['config', 'project', 'role', 'session', 'plan'].some(key => typeof values[key] !== 'string' || !values[key])) throw new VerbRefusal('metadata-migrate requires config, project, trusted role/session and plan; no extra arguments');
  const { project, readiness } = issueWriter(values, false);
  const configDigest = digest(files.readFileSync(String(values.config), 'utf8'));
  if (values.apply && values.rollback) throw new VerbRefusal('Migration apply and rollback are mutually exclusive');
  const common = { project, readiness, configDigest, path: String(values.plan), session: String(values.session) };
  if (values.apply || values.rollback) {
    if (typeof values.digest !== 'string' || !values.digest) throw new VerbRefusal('Migration apply/rollback requires the approved dry-run digest');
    requireReleasedWriter(readiness.testFixture, String(values.config), String(values.project));
    return { ...common, applying: true as const, digest: values.digest, rollback: Boolean(values.rollback) };
  }
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: project.root, encoding: 'utf8' }).trim();
  return { ...common, applying: false as const, revision, options: priorityOptions(project.priorities) };
}
