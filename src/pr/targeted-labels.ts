import { githubExec } from '../github/process.js';
import { githubPages } from './observation.js';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';

const label = z.object({ name: z.string() });

export function targetedLabels(repository: string, number: number, add: readonly string[], remove: readonly string[]) {
  const endpoint = `repos/${repository}/issues/${number}/labels`;
  if (add.length) {
    githubExec('gh', ['api', endpoint, '--method', 'POST', '--input', '-'], {
      encoding: 'utf8', input: JSON.stringify({ labels: add }),
    });
  }
  for (const name of remove) {
    githubExec('gh', ['api', `${endpoint}/${encodeURIComponent(name)}`, '--method', 'DELETE'], { encoding: 'utf8' });
  }
  const observed = new Set(githubPages(endpoint, label).map(row => row.name.toLowerCase()));
  if (add.some(name => !observed.has(name.toLowerCase())) || remove.some(name => observed.has(name.toLowerCase()))) {
    throw new VerbRefusal(`Issue or PR #${number} label readback mismatch; retry the same operation`);
  }
}

export function ensureLabel(repository: string, ...names: string[]) {
  ensureLabelColors(repository, names.map(name => ({ name, color: 'ededed' })));
}

export function ensureLabelColors(repository: string, requested: readonly { name: string; color: string }[]) {
  const rows = githubExec('gh', ['api', '--paginate', '--jq', '.[]', `repos/${repository}/labels?per_page=100`], { encoding: 'utf8' });
  const labels = new Set(rows.split('\n').filter(line => line.trim()).map(line => (JSON.parse(line) as { name: string }).name.toLowerCase()));
  for (const { name, color } of requested) {
    const key = name.toLowerCase();
    if (labels.has(key)) continue;
    githubExec('gh', ['api', `repos/${repository}/labels`, '--method', 'POST', '--input', '-'], { encoding: 'utf8', input: JSON.stringify({ name, color }) });
    labels.add(key);
  }
}
