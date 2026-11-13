#!/usr/bin/node
import { basename, dirname, join } from 'node:path';
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
const root = process.env.I247_CONFORMANCE_ROOT;
const command = basename(process.argv[1]);
const args = process.argv.slice(2);
const file = join(root, `${command}-steps.json`);
const steps = JSON.parse(readFileSync(file, 'utf8'));
const cursor = join(root, `${command}-cursor`);
let index = 0;
try { index = Number(readFileSync(cursor, 'utf8')); } catch {}
const expand = text => text.replaceAll('$ROOT', root).replaceAll('$CWD', process.cwd()).replaceAll('$NOW', new Date().toISOString());
const step = steps[index];
appendFileSync(join(root, 'processes.jsonl'), JSON.stringify({ command, args }) + '\n');
if (!step || !step.args.every((arg, i) => arg === '*' || expand(arg) === args[i]) || step.args.length !== args.length) {
  process.stderr.write(`Unexpected ${command} request ${index}: ${JSON.stringify(args)}\n`);
  process.exit(99);
}
writeFileSync(cursor, String(index + 1));
for (const [path, text] of Object.entries(step.files ?? {})) {
  const target = expand(path).replaceAll('$LAST', args.at(-1));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, expand(text));
}
process.stdout.write(expand(step.stdout ?? ''));
process.stderr.write(step.stderr ?? '');
process.exit(step.exit ?? 0);
