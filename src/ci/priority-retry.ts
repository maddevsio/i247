import { queueStatePath, requireIgnoredStateDirectory } from '../config/local-ignore.js';
import { withIssueWriter } from '../publication/issue-writer.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { githubExec } from '../github/process.js';
import { github } from '../pr/observation.js';

const retryRunSchema = z.object({ status: z.string(), conclusion: z.string().nullable().optional() });

const receipt = z.object({ run: z.int().positive(), phase: z.enum(['displaced', 'retry-uncertain']) });

/** Record the explicit retry before a queued run can be displaced. */
export function recordDisplacedRun(config: FactoryConfig, sha: string, run: number) {

  const project = config;
  const directory = queueStatePath(project.root, project.delivery.queue);
  requireIgnoredStateDirectory(project.root, directory);
  fs.mkdirSync(directory, { recursive: true });
  const path = join(directory, `${sha}-${run}.ci-retry`);
  try { fs.writeFileSync(path, JSON.stringify({ run, phase: 'displaced' }), { flag: 'wx', mode: 0o600, flush: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
}

/** A retry request with an uncertain outcome is never automatically sent twice. */
export function retryDisplacedRuns(config: FactoryConfig, sha: string) {
  if (config.policy.labelPrefix) return;

  const project = config;
  const directory = queueStatePath(project.root, project.delivery.queue);
  let names: string[];
  try { names = fs.readdirSync(directory); } catch { return; }
  const root = `repos/${project.githubReadiness!.ciSource!.repository}/actions/runs`;
  for (const name of names.filter(name => name.startsWith(`${sha}-`) && name.endsWith('.ci-retry'))) {
    const path = join(directory, name);
    const observed = receipt.parse(JSON.parse(fs.readFileSync(path, 'utf8')));
    withIssueWriter(project.githubReadiness!.ciSource!.repository, observed.run, () => {
      const retained = receipt.parse(JSON.parse(fs.readFileSync(path, 'utf8')));
      if (retained.phase !== 'displaced') return;
      const current = retryRunSchema.parse(github(`${root}/${retained.run}`));
      if (current.status !== 'completed' || current.conclusion !== 'cancelled') return;
      requireIgnoredStateDirectory(project.root, directory);
      fs.writeFileSync(path, JSON.stringify({ ...retained, phase: 'retry-uncertain' }), { mode: 0o600, flush: true });
      githubExec('gh', ['api', `${root}/${retained.run}/rerun`, '--method', 'POST'], { encoding: 'utf8', timeout: 30000 });
    });
  }
}

/** Superseding a queued batch retains its outstanding explicit retries. */
export function carryDisplacedRuns(config: FactoryConfig, previous: string, next: string) {

  const project = config;
  const directory = queueStatePath(project.root, project.delivery.queue);
  for (const name of fs.readdirSync(directory).filter(name => name.startsWith(`${previous}-`) && name.endsWith('.ci-retry'))) {
    const path = join(directory, name);
    requireIgnoredStateDirectory(project.root, directory);
    const target = join(directory, next + name.slice(previous.length));
    try { fs.writeFileSync(target, fs.readFileSync(path), { flag: 'wx', mode: 0o600, flush: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    fs.rmSync(path);
  }
}
