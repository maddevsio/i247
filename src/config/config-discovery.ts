import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** Discover the target configuration only; packaged templates never select a project. */
export function discoverConfig(directory = process.cwd()): string | undefined {
  let current = resolve(directory);
  for (;;) {
    const candidate = join(current, 'i247.yaml');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}
