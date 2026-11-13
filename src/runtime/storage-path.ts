import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Keep existing shared stores/locks in place; new installations use i247 (ADR i247-compatible-rename). */
export function storagePath(base: string): string {
  const legacy = join(base, 'project-24-7');
  return existsSync(legacy) ? legacy : join(base, 'i247');
}
