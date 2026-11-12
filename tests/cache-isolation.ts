import { afterAll } from 'vitest';
import { temporaryDirectory } from './temp-directory.js';

// Writers in independent test files represent independent accounts/hosts.
const cache = temporaryDirectory('factory-test-cache-');
const original = process.env.XDG_CACHE_HOME;
process.env.XDG_CACHE_HOME = cache.path;
afterAll(() => {
  if (original === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = original;
  cache.remove();
});
