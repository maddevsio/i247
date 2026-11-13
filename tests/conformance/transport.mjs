#!/usr/bin/node
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';

// This executable replaces gh at its existing process boundary. It never forwards.
const root = process.env.I247_CONFORMANCE_ROOT;
const args = process.argv.slice(2);
const input = readFileSync(0, 'utf8');
const request = { args, input };
appendFileSync(`${root}/requests.jsonl`, JSON.stringify(request) + '\n');
const fixture = JSON.parse(readFileSync(`${root}/transport.json`, 'utf8'));
const index = Number(readFileSync(`${root}/cursor`, 'utf8'));
writeFileSync(`${root}/cursor`, String(index + 1));
const step = fixture[index];
if (!step || JSON.stringify(args) !== JSON.stringify(step.args)) {
  process.stderr.write(`Unexpected fixture request ${index}\n`);
  process.exit(99);
}
const bindingsFile = `${root}/bindings.json`;
let bindings = {};
try { bindings = JSON.parse(readFileSync(bindingsFile, 'utf8')); } catch {}
if (step.input && input) {
  try {
    const recorded = JSON.parse(step.input);
    const actual = JSON.parse(input);
    for (const key of Object.keys(recorded)) {
      if (typeof recorded[key] === 'string' && recorded[key] !== actual[key]) bindings[recorded[key]] = actual[key];
    }
  } catch {}
}
writeFileSync(bindingsFile, JSON.stringify(bindings));
function substitute(value) {
  if (typeof value === 'string') return bindings[value] ?? value;
  if (Array.isArray(value)) return value.map(substitute);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k,substitute(v)]));
  return value;
}
let response = step.stdout;
if (typeof response === 'string') { try { response = JSON.parse(response); } catch {} }
response = substitute(response);
process.stdout.write(typeof response === 'string' ? response : JSON.stringify(response));
process.stderr.write(step.stderr ?? '');
process.exit(step.exit ?? 0);
