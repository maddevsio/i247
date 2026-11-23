import * as test from 'vitest';
import * as fs from 'node:fs';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { join } from 'node:path';
import { installCli } from '../../src/runtime/install-cli.js';

let temp: ReturnType<typeof temporaryDirectory>;
test.beforeEach(() => { temp = temporaryDirectory('i247-install-'); });
test.afterEach(() => { test.vi.unstubAllEnvs(); temp.remove(); });

test.it('installs and replaces the launcher in an isolated PATH directory', () => {
  const target = join(temp.path, 'bin');
  const launcher = installCli('/checkout', target);
  test.expect(fs.readlinkSync(launcher)).toBe('/checkout/bin/i247.mjs');
  fs.rmSync(launcher);
  fs.writeFileSync(launcher, 'old launcher');
  installCli('/new-checkout', target);
  test.expect(fs.readlinkSync(launcher)).toBe('/new-checkout/bin/i247.mjs');
  test.expect(installCli('/path-checkout', '', `/missing:${target}`)).toBe(launcher);
});

test.it('refuses an empty or unavailable writable PATH', () => {
  test.expect(() => installCli('/checkout', '', '')).toThrow('No writable directory');
  test.expect(() => installCli('/checkout', '', ':')).toThrow('No writable directory');
  test.vi.stubEnv('PATH', undefined);
  test.expect(() => installCli('/checkout', '')).toThrow('No writable directory');
});
