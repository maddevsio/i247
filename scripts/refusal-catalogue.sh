#!/bin/sh
# Generated review inventory: baseline constructor sites, classifications and current counts.
set -eu
node --input-type=module - "$@" <<'JS'
import ts from 'typescript';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
const base = process.argv[2] ?? 'HEAD';
const git = args => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const paths = git(['ls-tree', '-r', '--name-only', base, 'src']).trim().split('\n').filter(p => p.endsWith('.ts'));
const sources = new Map(paths.map(path => [path, ts.createSourceFile(path, git(['show', `${base}:${path}`]), ts.ScriptTarget.Latest, true)]));
const imports = new Map(paths.map(path => [path, [...sources.get(path).text.matchAll(/(?:from\s*|import\s*\()\s*['"](\.[^'"]+)['"]/g)].map(m => posix.normalize(posix.join(posix.dirname(path), m[1])).replace(/\.js$/, '.ts'))]));
const verbs = new Map();
for (const entry of paths.filter(p => /^src\/commands\/[^/]+\/entry.ts$/.test(p))) {
  const seen = new Set();
  const visit = path => { if (seen.has(path)) return; seen.add(path); for (const dependency of imports.get(path) ?? []) visit(dependency); };
  visit(entry);
  verbs.set(entry.split('/')[2], seen);
}
const noticeFiles = new Set(['ci-occupancy', 'ci-priority', 'throttle-assignment', 'throttle-ci', 'throttle-runtime']);
const followups = {
  capacity: 'Reset spending/identity/uncertain mutation protections kept; review quota eligibility and freshness policy separately.',
  ci: '#455 owns occupancy/priority notices. Keep exact-SHA and retained dispatch/merge identity gates.',
  cli: 'Keep processable input and authority checks; audit legacy rename/shape friction and command-receipt waiting next.',
  config: '#435/#452 own config-check changes; keep schema, authority and persistence checks; audit diagnostic next hints.',
  delivery: 'Keep exact-SHA CI, independent decisions, expected-head and recovery gates; outside this slice.',
  findings: 'Keep authority and invalid input handling; audit wrapped diagnostic recovery hints.',
  github: '#446/#456 own launcher/writer-release. Keep identity, concurrent writes and delivery evidence; query policy lint now runs in tests; soft body targets notice, hard caps remain.',
  native: 'Keep identity, graph validity, write-plan and readback checks; audit admission policy friction separately.',
  output: 'Keep unsupported rendering input rejection; audit diagnostic next hints.',
  pr: 'Keep bounded observation and processable body input; audit prose-only policy separately.',
  publication: 'Keep concurrent metadata/readback protection.',
  quality: 'Keep invalid duration and unreadable history input rejection.',
  task: 'Keep assignment, lifecycle, checkout and input checks; audit dependency/admission, cleanup and template policy separately.',
  throttle: 'Convert quota state and lane occupancy to notices here; keep unreadable/persistence ledger safeguards for a separate store simplification slice.',
};
const classify = (path, message) => {
  const file = posix.basename(path, '.ts');
  if (path === 'src/cli/command-receipt.ts' || message.startsWith('`Publication pending: requestId=') || message.startsWith('`Writer busy')) return ['notice', 'bounded wait (120s), then retain safety refusal on timeout'];
  if (path === 'src/github/body-budget.ts' || message.startsWith('`Metadata body cannot fit')) return ['notice', 'soft target notices; only the 65536-byte hard cap refuses'];
  if (path === 'src/github/github-query-budget.ts') return ['remove', 'query policy lint moved to tests over owned queries'];
  if (path === 'src/cli/cli-input.ts' && /was renamed/.test(message)) return ['remove', 'dead rename guard removed; ordinary unknown input handling applies'];
  if (path === 'src/delivery/delivery-freshness.ts' && message.includes('behind ${base.ref}')) return ['remove', 'obsolete main-merge rule removed (#405)'];
  if (path === 'src/ci/queue-ci.ts' && message.includes('CI dispatch refused')) return ['remove', 'head_behind_main branch removed (#405); actual conflicts and changed identity still refuse'];
  if (noticeFiles.has(file)) return ['notice', file === 'ci-occupancy' ? 'notice (#455), applied from main' : file === 'ci-priority' ? 'notice (#444), applied from main' : 'applied in this slice'];
  return ['keep', followups[path.split('/')[1]]];
};
const sites = [];
for (const [path, source] of sources) {
  const walk = node => {
    if (ts.isNewExpression(node) && /^(VerbRefusal|AdmissionBusy)$/.test(node.expression.getText(source))) {
      const message = node.arguments?.[0]?.getText(source) ?? '';
      const [classification, disposition] = classify(path, message);
      sites.push({ path, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, message, classification, disposition });
    }
    ts.forEachChild(node, walk);
  };
  walk(source);
}
const currentPaths = [...new Set(git(['ls-files', '--cached', '--others', '--exclude-standard', 'src']).trim().split('\n'))].filter(p => p.endsWith('.ts') && existsSync(p));
const introduced = [];
const current = currentPaths.reduce((count, path) => {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  const walk = node => {
    if (ts.isNewExpression(node) && /^(VerbRefusal|AdmissionBusy)$/.test(node.expression.getText(source))) {
      count++;
      const message = node.arguments?.[0]?.getText(source) ?? '';
      if (!sites.some(site => site.path === path && site.message === message)) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        introduced.push({ path, line, message });
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(source); return count;
}, 0);
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replaceAll('\n', ' ');
console.log(`# Refusal catalogue (#457)\n\nGenerated by \`sh scripts/refusal-catalogue.sh ${base}\`. Baseline: ${base}. Constructor sites: **${sites.length} before / ${current} after**. Classifications: ${sites.filter(s => s.classification === 'keep').length} keep, ${sites.filter(s => s.classification === 'notice').length} notice, ${sites.filter(s => s.classification === 'remove').length} remove.\n\nThe table inventories every baseline constructor, including returned/wrapped refusals. Messages are exact source expressions (dynamic values remain expressions). Verb sets below are conservative static import reachability, not runtime proof; shared dispatcher imports can overapproximate. Unreachable from registered entries is labelled shared/startup. Remaining sites retain their keep classification per supervisor review; dispositions identify the revised groups, including mixed sites that retain hard safety checks.\n`);
console.log('## Follow-up by area\n');
for (const [area, reason] of Object.entries(followups)) console.log(`- ${area}: ${reason}`);
console.log('- Concurrent handover (#437/#454) and sensors (#438/#453): their new code is outside this baseline; regenerate and classify it in the follow-up slice.\n');
console.log('## Verb sets (static reachability by file)\n');
for (const path of [...new Set(sites.map(s => s.path))]) console.log(`- ${path}: ${[...verbs].filter(([, files]) => files.has(path)).map(([verb]) => verb).join(', ') || 'shared/startup'}`);
console.log('\n## Sites\n\n| File:line | Message expression | Verb set | Class | Disposition / rule |\n| --- | --- | --- | --- | --- |');
for (const site of sites) console.log(`| ${site.path}:${site.line} | ${escape(site.message)} | ${site.path} | ${site.classification} | ${escape(site.disposition)} |`);
console.log('\n## Current changed/new refusal expressions (including bounded wait expiry)\n\n| File:line | Message expression | Class |\n| --- | --- | --- |');
for (const site of introduced) console.log(`| ${site.path}:${site.line} | ${escape(site.message)} | ${site.message.includes('after 120s') ? 'keep (bounded wait expired)' : 'keep (hard cap, identity or same-invocation writer ownership)'} |`);
JS
