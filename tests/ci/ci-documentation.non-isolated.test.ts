import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { checkDocumentation } from '../../src/ci/ci-documentation.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
const temporary = temporaryDirectory('ci-docs-');
it('validates changed relative Markdown links, handles deleted files and skips remote links and anchors', () => {
  mkdirSync(join(temporary.path, 'docs'), { recursive: true });
  writeFileSync(join(temporary.path, 'space file.md'), 'target');
  writeFileSync(join(temporary.path, 'docs/a.md'), '[x](../space%20file.md#anchor) [web](https://example.org) [anchor](#name) [absolute](/path) [title](<../space%20file.md> "title")');
  checkDocumentation(['docs/a.md', 'deleted.md', 'code.ts'], temporary.path);
  checkDocumentation([]);
  writeFileSync(join(temporary.path, 'docs/a.md'), '[bad](missing.md)');
  expect(() => checkDocumentation(['docs/a.md'], temporary.path)).toThrow('Broken Markdown link');
});
