import { dirname, join } from 'node:path';
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
export function processResponse(root, command, args, cwd) {
  const file = join(root, `${command}-steps.json`);
  const steps = JSON.parse(readFileSync(file, 'utf8'));
  const cursor = join(root, `${command}-cursor`);
  let index = 0;
  try { index = Number(readFileSync(cursor, 'utf8')); } catch {}
  const expand = text => text.replaceAll('$ROOT', root).replaceAll('$CWD', cwd).replaceAll('$NOW', new Date().toISOString());
  const step = steps[index];
  appendFileSync(join(root, 'processes.jsonl'), JSON.stringify({ command, args }) + '\n');
  if (!step || !step.args.every((arg, i) => arg === '*' || expand(arg) === args[i]) || step.args.length !== args.length) {
    return { stderr: `Unexpected ${command} request ${index}: ${JSON.stringify(args)}\n`, exit: 99 };
  }
  writeFileSync(cursor, String(index + 1));
  for (const [path, text] of Object.entries(step.files ?? {})) {
    const target = expand(path).replaceAll('$LAST', args.at(-1));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, expand(text));
  }
  return { stdout: expand(step.stdout ?? ''), stderr: step.stderr ?? '', exit: step.exit ?? 0 };
}
