import { execFileSync } from 'node:child_process';
import { VerbRefusal } from '../model/verb-refusal.js';

const units: Record<string, number> = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };

/** Counts each resolved file once per merge; clean merges contribute no files. */
export function conflictHotspots(since: string, cwd = process.cwd(), now = Date.now()) {
  const duration = /^([1-9][0-9]*)([smhdw])$/.exec(since);
  const milliseconds = duration ? Number(duration[1]) * units[duration[2]] : NaN;
  if (!Number.isSafeInteger(milliseconds) || milliseconds > now) throw new VerbRefusal('--since requires a positive duration such as 1d or 12h');
  const git = (args: string[]) => {
    try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch { throw new VerbRefusal('Cannot read local Git history'); }
  };
  const counts = new Map<string, number>();
  const start = new Date(now - milliseconds).toISOString();
  const merges = git(['log', '--all', '--merges', '--max-parents=2', `--since=${start}`, '--format=%H']).trim().split('\n').filter(Boolean);
  for (const merge of merges) {
    const files = git(['show', '--format=', '--remerge-diff', '--name-only', '-z', merge]).split('\0').filter(Boolean);
    for (const file of new Set(files)) counts.set(file, (counts.get(file) ?? 0) + 1);
  }
  return { since, files: [...counts].map(([file, count]) => ({ file, count })).sort((a, b) => b.count - a.count || a.file.localeCompare(b.file)) };
}
