import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, afterAll, vi } from 'vitest';
import { temporaryDirectory } from './temp-directory.js';

// Writers in independent test files represent independent accounts/hosts.
// Mock API traffic must not benchmark shared-disk fsync latency. File/lock semantics
// stay real; independent-process persistence tests select their own ordinary temp root.
const cache = temporaryDirectory('factory-test-cache-', existsSync('/dev/shm') ? '/dev/shm' : undefined);
const original = process.env.XDG_CACHE_HOME;
process.env.XDG_CACHE_HOME = cache.path;
afterAll(() => {
  if (original === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = original;
  cache.remove();
});

// Each test starts an independent command history; restart tests retain state within a test.
beforeEach(() => {
  rmSync(join(cache.path, 'installation-state'), { recursive: true, force: true });
  rmSync(join(cache.path, 'i247', 'github-requests'), { recursive: true, force: true });
  vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
});
