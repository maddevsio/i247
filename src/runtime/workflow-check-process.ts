import { spawn } from 'node:child_process';

const script = `
  const [source, method, input] = process.argv.slice(1);
  try {
    const operation = (await import(source))[method];
    process.send({ result: await operation(...JSON.parse(input)) });
  } catch (error) {
    process.send({ failure: error instanceof Error ? error.message : String(error) });
  }
`;

type Reply<T> = { result: T } | { failure: string };

/** Keep synchronous GitHub calls and their subprocesses outside the workflow host. */
export function runWorkflowCheck<T>(source: URL, method: string, args: readonly unknown[], signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, source.href, method, JSON.stringify(args)], {
      detached: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    let reply: Reply<T> | undefined;
    const abort = () => {
      try { process.kill(-child.pid!, 'SIGKILL'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') reject(error); }
    };
    signal.addEventListener('abort', abort, { once: true });
    child.once('message', message => { reply = message as Reply<T>; });
    child.once('error', reject);
    child.once('close', code => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) reject(signal.reason);
      else if (code !== 0 || !reply) reject(new Error(`Workflow check exited without a result (status ${code})`));
      else if ('failure' in reply) reject(new Error(reply.failure));
      else resolve(reply.result);
    });
  });
}
