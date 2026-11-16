import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** Prefer the nearest target configuration; retain explicit launcher fallback. */
export function discoverConfig(directory = process.cwd(), fallback?: string): string | undefined {
  let current = resolve(directory);
  for (;;) {
    const candidate = join(current, 'i247.yaml');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(current);
    if (parent === current) return fallback;
    current = parent;
  }
}
