import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { z } from 'zod';
import { loadConfig } from './config-file.js';
import type { runtimeCommand } from './harness-runtime.js';

const task = z.object({ owner: z.string(), decisions: z.array(z.object({
  scope: z.string(), purpose: z.string(), decision: z.object({ verdict: z.string() }).nullable(),
})) });
const pull = z.object({ owner: z.string(), rows: z.array(z.object({ id: z.string(), verdict: z.string() })) });

function facts(name: string, output: string): Map<string, string> {
  const json: unknown = JSON.parse(output);
  if (name === 'task-status') {
    const parsed = task.parse(json);
    return new Map([['owner', parsed.owner], ...parsed.decisions.map(d => [`decision.${d.scope}.${d.purpose}`, d.decision?.verdict ?? 'unknown'] as [string, string])]);
  }
  const parsed = pull.parse(json);
  return new Map([['owner', parsed.owner], ...parsed.rows.map(row => [`outcome.${row.id}`, row.verdict] as [string, string])]);
}

function knownOwner(owner: string): boolean {
  return !/^(unknown|unassigned|❔)/i.test(owner);
}

/** Read both revisions with identical selectors and isolated writable provider/cache paths. */
export function runtimeSmoke(manifest: { project: string; config: string; issue: number; pr: number }[], release: string, current: string | null,
  env: NodeJS.ProcessEnv, run: typeof runtimeCommand, log: (line: string) => void): void {
  const sandbox = join(release, '.smoke');
  mkdirSync(sandbox);
  const smokeEnv = { ...env, HOME: sandbox, CODEX_HOME: join(sandbox, 'codex'), CLAUDE_CONFIG_DIR: join(sandbox, 'claude'), XDG_CONFIG_HOME: sandbox, XDG_CACHE_HOME: sandbox, XDG_STATE_HOME: sandbox, TMPDIR: sandbox,
    GH_CONFIG_DIR: process.env.GH_CONFIG_DIR ?? join(homedir(), '.config/gh') };
  const revisions = current ? [current, release] : [release];
  const catalogs = revisions.map(path => JSON.parse(readFileSync(join(path, 'src/commands.json'), 'utf8')) as { name: string }[]);
  for (const entry of manifest) {
    const selected = loadConfig(entry.config);
    if (!selected.projects[entry.project] || selected.capacitySource) throw new Error('Smoke requires a configured project and built-in read-only capacity source');
    const projectArgs = ['--project', entry.project];
    const selectors: Record<string, string[]> = {
      briefing: [...projectArgs, '--role', selected.topology.coordinator],
      'task-status': [...projectArgs, '--issue', String(entry.issue)],
      'pr-status': [...projectArgs, '--pr', String(entry.pr), '--issue', String(entry.issue)],
      capacity: ['--role', selected.topology.coordinator, '--session', 'runtime-smoke'],
      board: projectArgs,
    };
    for (const name of Object.keys(selectors)) {
      let baseline: Map<string, string> | null = null;
      for (const [index, path] of revisions.entries()) {
        if (!catalogs[index].some(command => command.name === name)) {
          if (name !== 'board') throw new Error(`Smoke command unavailable: ${name}`);
          log('board: not provided by this revision');
          continue;
        }
        const output = run('node', ['--import', 'tsx', 'src/main.ts', '--config', entry.config, '--format', 'json', ...selectors[name], name], path, smokeEnv);
        if (!current || !['task-status', 'pr-status'].includes(name)) continue;
        const observed = facts(name, output);
        if (baseline) {
          for (const [field, before] of baseline) {
            const after = observed.get(field);
            const regression = field === 'owner' ? knownOwner(before) && before !== after : before === 'passed' && after !== 'passed';
            if (regression) throw new Error(`Smoke regression: ${entry.project} issue #${entry.issue} ${name}.${field}`);
          }
        }
        baseline = observed;
      }
    }
  }
}
