import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FactoryConfig } from './config.js';
import { ciSnapshot } from './ci.js';
import { candidateTitle } from './ci-identity.js';
import { waitForCi } from './ci-wait.js';
import { githubExec, rethrowGithubRateLimit } from './github-process.js';

/** One durable intent per exact CI candidate; uncertain external execution is observed, never repeated. */
export async function queueCi(config: FactoryConfig, projectId: string, pr: number, sha: string, ref: string) {
  const project = config.projects[projectId];
  const settings = project.deliveryQueue;
  const request = { project: projectId, sha, pr: String(pr) };
  const initial = ciSnapshot(config, request);
  if (initial.status === 'no-run' && !ref) return initial;
  if (initial.status === 'no-run') {
    const binding = { repository: initial.repository!, workflow: initial.workflow!, sha, ref, pr };
    const directory = resolve(project.root, settings.stateDirectory);
    mkdirSync(directory, { recursive: true });
    const path = join(directory, createHash('sha256').update(JSON.stringify(binding)).digest('hex') + '.dispatch');
    let dispatch = true;
    try { writeFileSync(path, JSON.stringify(binding), { flag: 'wx', mode: 0o600, flush: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      dispatch = false;
    }
    if (dispatch) {
      const fields = { expected_sha: sha, ...candidateTitle(sha, ref, String(pr)) };
      try {
        githubExec('gh', ['workflow', 'run', binding.workflow, '--repo', binding.repository, '--ref', ref,
          ...Object.entries(fields).flatMap(([key, value]) => ['--field', `${key}=${value}`])],
        { encoding: 'utf8', timeout: settings.gitTimeoutMs, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (error) { rethrowGithubRateLimit(error); }
    }
  }
  // Reuse the observation above. A discovery poll after dispatch waits the configured interval.
  return waitForCi(config, request, message => { process.stderr.write(message); }, {
    initial, intervalMs: settings.ciPollIntervalMs, timeoutMs: settings.ciWaitTimeoutMs,
  });
}
