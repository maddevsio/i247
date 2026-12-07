import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const sourceDirectory = /^(?:src|tests|scripts|bin|lint-plugins)\//;
const sourceExtension = /\.(?:[cm]?[jt]sx?|sh)$/;
const namedHome = String.raw`(?:/(?:home|Users)/|(?:/mnt/[a-z]/|[a-z]:[/\\]+)Users[/\\]+)[\w.@-]+`;
const personalMount = String.raw`(?:/(?:run/)?media/[\w.@-]+/[^/\s'"\x60]+|/Volumes/[\w.@-]+)`;
const machinePath = new RegExp(String.raw`(?<![\w.~/\\$}{-])(?:${namedHome}|${personalMount})(?=$|[/\\\s'"\x60),;:])`, 'i');

function isSource(path: string) {
  return path === 'Makefile' || path === 'bin/i247' || (sourceDirectory.test(path) && sourceExtension.test(path));
}

export function checkSourcePortability(root: string): void {
  const tracked = execFileSync('git', ['ls-files', '--cached', '--deduplicate', '-z'], { cwd: root, encoding: 'utf8' });
  const errors: string[] = [];
  for (const path of tracked.split('\0').filter(isSource)) {
    const file = join(root, path);
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    const lines = readFileSync(file, 'utf8').split(/\r\n|[\n\r]/);
    for (const [index, line] of lines.entries()) {
      if (machinePath.test(line)) errors.push(`${path}:${index + 1}: Machine-specific absolute path`);
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
}
