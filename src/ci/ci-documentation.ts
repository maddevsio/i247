import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Offline local-link validation for changed Markdown; deleted documents need no check. */
export function checkDocumentation(files: string[], root = process.cwd()): void {
  for (const file of files.filter(path => path.endsWith('.md'))) {
    const path = resolve(root, file);
    if (!existsSync(path)) continue;
    const source = readFileSync(path, 'utf8');
    for (const match of source.matchAll(/\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g)) {
      const target = match[1].replace(/^<|>$/g, '').split('#')[0];
      if (!target || /^[a-z][a-z\d+.-]*:|^\//i.test(target)) continue;
      if (!existsSync(resolve(dirname(path), decodeURIComponent(target)))) throw new Error(`Broken Markdown link: ${file} → ${target}`);
    }
  }
}
