import { spawnSync } from 'node:child_process';

const defaultTimeoutMs = 30000;

/** Bounded read-only probes; failed observations remain unknown. */
export function probe(command: string, args: string[], cwd = process.cwd(), timeout = defaultTimeoutMs): string | undefined {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout, killSignal: 'SIGKILL', maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'] });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

export function quote(value: string) { return `'${value.replaceAll("'", "'\\''")}'`; }
