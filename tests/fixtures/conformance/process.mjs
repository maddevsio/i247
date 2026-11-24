import childProcess from 'node:child_process';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { Readable } from 'node:stream';
/**
 * @param {string} root
 * @param {string} command
 * @param {string[]} args
 * @param {string} cwd
 * @returns {{ stdout?: string, stderr?: string, exit: number }}
 */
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


function useRecordedT3Http(root) {
  // Intercept local T3 reads at the HTTP boundary and reuse ordered fixture matching.
  http.request = (url, options, onResponse) => {
    const request = new EventEmitter();
    return Object.assign(request, {
      end() {
        const headers = options.headers;
        const args = [options.method, url.href, headers['x-t3-orchestration-protocol'], headers.authorization ?? ''];
        const reply = processResponse(root, 't3-http', args, process.cwd());
        if (reply.exit !== 0) request.emit('error', new Error(reply.stderr));
        else onResponse(Object.assign(Readable.from([Buffer.from(reply.stdout)]), { statusCode: 200 }));
      },
    });
  };
}

// Intercept the real absolute-node boundary; never run npm or runtime smoke live.
if (process.env.I247_CONFORMANCE_ROOT) {
  for (const method of ['spawn', 'spawnSync']) {
    const original = childProcess[method];
    childProcess[method] = (command, args, options) => {
      const root = process.env.I247_CONFORMANCE_ROOT;
      if (command === './bin/i247' || command === process.execPath && args[0] === 'dist/main.js') {
        return original(join(root, 'bin/node'), args, options);
      }
      if (command === process.execPath && args[0] === join(dirname(process.execPath), 'npm')) {
        return original(join(root, 'bin/npm'), args.slice(1), options);
      }
      return original(command, args, options);
    };
  }
  if (existsSync(join(process.env.I247_CONFORMANCE_ROOT, 't3-http-steps.json'))) {
    useRecordedT3Http(process.env.I247_CONFORMANCE_ROOT);
  }
  syncBuiltinESMExports();
}
