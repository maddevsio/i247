import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { z } from 'zod';
import { loadConfig } from '../config/config-file.js';
import { coreStore } from '../config/state/core-store.js';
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

/** Read both revisions against the same target with isolated writable provider/cache paths. */
export function runtimeSmoke(manifest: ReturnType<typeof prepareSmoke>[], release: string, current: string | null,
  env: NodeJS.ProcessEnv, run: typeof runtimeCommand, log: (line: string) => void): void {
  const sandbox = join(release, '.smoke');
  mkdirSync(sandbox);
  const smokeEnv = { ...env, HOME: sandbox, CODEX_HOME: join(sandbox, 'codex'), CLAUDE_CONFIG_DIR: join(sandbox, 'claude'), XDG_CONFIG_HOME: sandbox, XDG_CACHE_HOME: sandbox, XDG_STATE_HOME: sandbox, TMPDIR: sandbox,
    GH_CONFIG_DIR: process.env.GH_CONFIG_DIR ?? join(homedir(), '.config/gh') };
  const revisions = current ? [current, release] : [release];
  const catalogs = revisions.map(path => {
    const grouped = join(path, 'src/commands/commands.json');
    const legacy = join(path, 'src/commands.json');
    const catalog = [grouped, legacy].find(file => existsSync(file)) ?? join(path, 'dist/commands/commands.json');
    return JSON.parse(readFileSync(catalog, 'utf8')) as SmokeCommand[];
  });
  for (const { entry, selectors } of manifest) {
    for (const name of Object.keys(selectors)) {
      let baseline: Map<string, string> | null = null;
      for (const [index, path] of revisions.entries()) {
        const output = observeSmokeRevision(entry, name, selectors[name], { path, catalog: catalogs[index], retained: path === current }, smokeEnv, run, log);
        if (output === null) continue;
        if (!current || !['task-status', 'pr-status'].includes(name)) continue;
        const observed = smokeFacts(entry, name, output);
        if (baseline) {
          compareSmokeFacts(entry, name, baseline, observed);
        }
        baseline = observed;
      }
    }
  }
}

type SmokeCommand = { name: string; inputs?: string };
type SmokeRevision = { path: string; catalog: SmokeCommand[]; retained: boolean };

type SmokeEntry = { project: string; config: string; issue: number; pr: number };

function smokeFacts(entry: SmokeEntry, name: string, output: string) {
  try { return facts(name, output); }
  catch { throw new Error(`Smoke ${name} failed for --config ${JSON.stringify(entry.config)}: invalid comparison output`); }
}

function smokeFailure(entry: SmokeEntry, command: string, diagnostic = ''): Error {
  const reasons = [
    'Selected configuration belongs to another installation store; choose a dedicated state.directory instead of sharing defaults across configs',
    'Selected configuration belongs to another workflow installation. Choose a dedicated state.directory.',
    'State installation/path mismatch; use explicit stopped state relocation, never initialize an empty replacement',
  ];
  const lines = diagnostic.split(/\r?\n/);
  const reason = reasons.find(message => lines.includes(message) || lines.includes(`refused: ${message}`));
  return new Error(`Smoke ${command} failed for --config ${JSON.stringify(entry.config)}: ${reason ?? 'inspect the selected config and run the read-only command directly for details'}`);
}

function loadSmokeConfig(entry: SmokeEntry) {
  try {
    const config = loadConfig(entry.config);
    coreStore(config).read();
    return config;
  } catch (error) {
    throw smokeFailure(entry, 'briefing preflight', String(error).replace(/^Error: /, ''));
  }
}

export function prepareSmoke(entry: SmokeEntry) {
  const selected = loadSmokeConfig(entry);
  if (selected.id !== entry.project || selected.capacitySource) throw new Error(`Smoke preflight for --config ${JSON.stringify(entry.config)} requires a configured project and built-in read-only capacity source`);
  const selectors: Record<string, string[]> = {
    briefing: ['--role', selected.topology.entrypoint],
    'task-status': ['--issue', String(entry.issue)],
    'pr-status': ['--pr', String(entry.pr), '--issue', String(entry.issue)],
    capacity: ['--role', selected.topology.entrypoint, '--session', 'runtime-smoke'],
    board: [],
  };
  return { entry, selectors };
}

function observeSmokeRevision(entry: SmokeEntry, name: string, selectors: string[], revision: SmokeRevision, smokeEnv: NodeJS.ProcessEnv,
  run: typeof runtimeCommand, log: (line: string) => void) {
  const command = revision.catalog.find(entry => entry.name === name);
  if (!command) {
    if (name !== 'board') throw new Error(`Smoke command unavailable: ${name} for --config ${JSON.stringify(entry.config)}`);
    log('board: not provided by this revision');
    return null;
  }
  // The retained release can still require its retired selector during the cutover.
  const retainedSelector = revision.retained && command.inputs?.includes('--project ') ? ['--project', entry.project] : [];
  return run('node', ['dist/main.js', '--config', entry.config, '--format', 'json', ...retainedSelector, ...selectors, name], revision.path, smokeEnv, stderr => smokeFailure(entry, name, stderr));
}

function compareSmokeFacts(entry: SmokeEntry, name: string, baseline: Map<string, string>, observed: Map<string, string>) {
  for (const [field, before] of baseline) {
    const after = observed.get(field);
    const regression = field === 'owner' ? knownOwner(before) && before !== after : before === 'passed' && after !== 'passed';
    if (regression) throw new Error(`Smoke regression: ${entry.project} issue #${entry.issue} ${name}.${field} for --config ${JSON.stringify(entry.config)}`);
  }
}
