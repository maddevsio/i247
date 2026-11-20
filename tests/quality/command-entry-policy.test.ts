import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { commandEntryErrors } from '../../src/quality/command-entry-policy.js';
import { runOrganisationCheck } from '../../src/quality/organisation.js';

function entryDirectory() {
  const directory = temporaryDirectory('entry-policy-');
  onTestFinished(directory.remove);
  mkdirSync(join(directory.path, 'src/commands/fixture'), { recursive: true });
  return directory.path;
}

it.each([
  'export const unused = 1;', 'export function unused() {}', 'export class Unused {}',
  'export type Unused = string;', 'export { unused } from "./helper.js";',
  'export * from "./helper.js";', 'export default 1;', 'export default function unused() {}',
])('rejects exports in dynamic roots through the organisation gate: %s', source => {
  const root = entryDirectory();
  mkdirSync(join(root, 'tests'));
  writeFileSync(join(root, '.organisation.json'), JSON.stringify({ entryPoints: [], maxFilesPerDirectory: 64 }));
  writeFileSync(join(root, 'src/commands/fixture/entry.ts'), source);
  expect(() => runOrganisationCheck(root)).toThrow('Command entry must be side-effect-only (no exports)');
});

it('allows registration side effects and ordinary exported helpers', () => {
  const root = entryDirectory();
  const entry = 'commands/fixture/entry.ts';
  const helper = 'commands/fixture/helper.ts';
  writeFileSync(join(root, 'src', entry), 'import "./helper.js"; const word = "export"; register(word);');
  writeFileSync(join(root, 'src', helper), 'export const helper = 1;');
  expect(commandEntryErrors(root, [entry, helper])).toEqual([]);
});
