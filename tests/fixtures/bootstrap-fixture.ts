import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from './temp-directory.js';
import { onTestFinished } from 'vitest';
import { twoTargetConfigFile } from './config-examples.js';

export function testBootstrapTargets(prefix?: string) {
  const targets = twoTargetConfigFile(prefix);
  onTestFinished(targets.remove);
  return targets;
}

export function handoffTransport() {
  const temp = temporaryDirectory('handoff-gh-');
  const log = join(temp.path, 'calls');
  writeFileSync(join(temp.path, 'gh'), '#!/bin/sh\n[ "$1" = auth ] && exit 0\nprintf "%s\\n" "$*" >> "$HANDOFF_LOG"\n[ "$2" = graphql ] && cat >> "$HANDOFF_LOG"\nexit 1\n', { mode: 0o755 });
  writeFileSync(join(temp.path, 't3'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const version = JSON.stringify({ version: '0.1.0', origin: 'source', sha: 'a'.repeat(40) });
  writeFileSync(join(temp.path, 'i247'), `#!/bin/sh
[ "$*" = "version --format json" ] || exit 2
printf '%s\\n' '${version}'
`, { mode: 0o755 });
  return {
    remove: temp.remove,
    env: { ...process.env, PATH: `${temp.path}:${process.env.PATH}`, HANDOFF_LOG: log, XDG_CACHE_HOME: join(temp.path, 'cache') },
    reset: () => writeFileSync(log, ''),
    calls: () => readFileSync(log, 'utf8'),
  };
}
