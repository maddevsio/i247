import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryDirectory } from './temp-directory.js';
import { afterAll } from 'vitest';
import { twoTargetConfigFile } from './fixture.js';

const targets = twoTargetConfigFile();

afterAll(() => targets.remove());

export const targetExample = targets.path;
export const targetConfigs = targets.paths;

export function handoffTransport() {
  const temp = temporaryDirectory('handoff-gh-');
  const log = join(temp.path, 'calls');
  writeFileSync(join(temp.path, 'gh'), '#!/bin/sh\n[ "$1" = auth ] && exit 0\nprintf "%s\\n" "$*" >> "$HANDOFF_LOG"\n[ "$2" = graphql ] && cat >> "$HANDOFF_LOG"\nexit 1\n', { mode: 0o755 });
  for (const command of ['i247', 't3']) writeFileSync(join(temp.path, command), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return {
    remove: temp.remove,
    env: { ...process.env, PATH: `${temp.path}:${process.env.PATH}`, HANDOFF_LOG: log, XDG_CACHE_HOME: join(temp.path, 'cache') },
    reset: () => writeFileSync(log, ''),
    calls: () => readFileSync(log, 'utf8'),
  };
}
