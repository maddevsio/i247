import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, afterAll, vi } from 'vitest';
import { temporaryDirectory } from './temp-directory.js';

// Writers in independent test files represent independent accounts/hosts.
// Mock API traffic must not benchmark shared-disk fsync latency. File/lock semantics
// stay real; independent-process persistence tests select their own ordinary temp root.
const cache = temporaryDirectory('factory-test-cache-', existsSync('/dev/shm') ? '/dev/shm' : undefined);
const original = process.env.XDG_CACHE_HOME;
const originalT3Home = process.env.T3CODE_HOME;
process.env.XDG_CACHE_HOME = cache.path;
process.env.T3CODE_HOME = join(cache.path, 't3');
// Product tests provide their own caller evidence instead of inheriting the runner's native chat.
const callerKeys = ['T3CODE_THREAD_ID', 'ORCA_AGENT_SESSION_ID', 'ORCA_TERMINAL_HANDLE'];
const callerMarkers = callerKeys.map(key => [key, process.env[key]] as const);
for (const key of callerKeys) delete process.env[key];
afterAll(() => {
  if (original === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = original;
  if (originalT3Home === undefined) delete process.env.T3CODE_HOME;
  else process.env.T3CODE_HOME = originalT3Home;
  for (const [key, value] of callerMarkers) {
    if (value !== undefined) process.env[key] = value;
  }
  cache.remove();
});

// Each test starts an independent command history; restart tests retain state within a test.
beforeEach(() => {
  rmSync(join(cache.path, 'installation-state'), { recursive: true, force: true });
  rmSync(join(cache.path, 'i247', 'github-requests'), { recursive: true, force: true });
  vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
});
