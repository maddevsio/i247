import { withIssueWriter } from '../publication/issue-writer.js';
import * as fs from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { githubExec } from '../github/github-process.js';
import { github } from '../pr/pr-observation.js';

const receipt = z.object({ run: z.number().int().positive(), phase: z.enum(['displaced', 'retry-uncertain']) });

/** Record the explicit retry before a queued run can be displaced. */
export function recordDisplacedRun(config: Pick<FactoryConfig, 'projects'>, projectId: string, sha: string, run: number) {
  const project = config.projects[projectId];
  const directory = resolve(project.root, project.delivery.queue.stateDirectory);
  fs.mkdirSync(directory, { recursive: true });
  const path = join(directory, `${sha}-${run}.ci-retry`);
  try { fs.writeFileSync(path, JSON.stringify({ run, phase: 'displaced' }), { flag: 'wx', mode: 0o600, flush: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
}

/** A retry request with an uncertain outcome is never automatically sent twice. */
export function retryDisplacedRuns(config: Pick<FactoryConfig, 'projects'>, projectId: string, sha: string) {
  const project = config.projects[projectId];
  const directory = resolve(project.root, project.delivery.queue.stateDirectory);
  let names: string[];
  try { names = fs.readdirSync(directory); } catch { return; }
  const root = `repos/${project.githubReadiness!.ciSource!.repository}/actions/runs`;
  for (const name of names.filter(name => name.startsWith(`${sha}-`) && name.endsWith('.ci-retry'))) {
    const path = join(directory, name);
    const observed = receipt.parse(JSON.parse(fs.readFileSync(path, 'utf8')));
    withIssueWriter(project.githubReadiness!.ciSource!.repository, observed.run, () => {
      const retained = receipt.parse(JSON.parse(fs.readFileSync(path, 'utf8')));
      if (retained.phase !== 'displaced') return;
      const current = z.object({ status: z.string(), conclusion: z.string().nullable().optional() }).parse(github(`${root}/${retained.run}`));
      if (current.status !== 'completed' || current.conclusion !== 'cancelled') return;
      fs.writeFileSync(path, JSON.stringify({ ...retained, phase: 'retry-uncertain' }), { mode: 0o600, flush: true });
      githubExec('gh', ['api', `${root}/${retained.run}/rerun`, '--method', 'POST'], { encoding: 'utf8', timeout: 30000 });
    });
  }
}

/** Superseding a queued batch retains its outstanding explicit retries. */
export function carryDisplacedRuns(config: Pick<FactoryConfig, 'projects'>, projectId: string, previous: string, next: string) {
  const project = config.projects[projectId];
  const directory = resolve(project.root, project.delivery.queue.stateDirectory);
  for (const name of fs.readdirSync(directory).filter(name => name.startsWith(`${previous}-`) && name.endsWith('.ci-retry'))) {
    const path = join(directory, name);
    const target = join(directory, next + name.slice(previous.length));
    try { fs.writeFileSync(target, fs.readFileSync(path), { flag: 'wx', mode: 0o600, flush: true }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    fs.rmSync(path);
  }
}
