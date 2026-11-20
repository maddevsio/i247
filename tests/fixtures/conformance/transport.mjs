import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';

// Respond only to recorded gh requests; the executable client never forwards.
/**
 * @param {string} root
 * @param {string[]} args
 * @param {string} input
 * @returns {{ stdout?: string, stderr?: string, exit: number }}
 */
export function transportResponse(root, args, input) {
  const request = { args, input };
  appendFileSync(`${root}/requests.jsonl`, JSON.stringify(request) + '\n');
  const fixture = JSON.parse(readFileSync(`${root}/transport.json`, 'utf8'));
  const index = Number(readFileSync(`${root}/cursor`, 'utf8'));
  writeFileSync(`${root}/cursor`, String(index + 1));
  const step = fixture[index];
  if (!step || JSON.stringify(args) !== JSON.stringify(step.args)) {
    return { stderr: `Unexpected fixture request ${index}\n`, exit: 99 };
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
  return { stdout: typeof response === 'string' ? response : JSON.stringify(response), stderr: step.stderr ?? '', exit: step.exit ?? 0 };
}
