import { run } from '../../scripts/build/launcher-state.mjs';
import { repository } from './version.ts';

export function github(...args: string[]) {
  return run(process.cwd(), 'gh', args, { stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

export function api<T>(path: string, ...args: string[]): T {
  return JSON.parse(github('api', `repos/${repository}/${path}`, ...args)) as T;
}

export function pages<T>(path: string): T[] {
  return api<T[][]>(path, '--paginate', '--slurp').flat();
}
