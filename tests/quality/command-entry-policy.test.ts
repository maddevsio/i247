import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { commandEntryErrors } from '../../src/quality/command-entry-policy.js';
import { runOrganisationCheck } from '../../src/quality/organisation.js';

it.each([
  'export const unused = 1;', 'export function unused() {}', 'export class Unused {}',
  'export type Unused = string;', 'export { unused } from "./helper.js";',
  'export * from "./helper.js";', 'export default 1;', 'export default function unused() {}',
])('rejects exports in dynamic roots through the organisation gate: %s', source => {
  const directory = temporaryDirectory('entry-policy-');
  try {
    mkdirSync(join(directory.path, 'src/commands/fixture'), { recursive: true });
    mkdirSync(join(directory.path, 'tests'));
    writeFileSync(join(directory.path, '.organisation.json'), JSON.stringify({ entryPoints: [], maxFilesPerDirectory: 64 }));
    writeFileSync(join(directory.path, 'src/commands/fixture/entry.ts'), source);
    expect(() => runOrganisationCheck(directory.path)).toThrow('Command entry must be side-effect-only (no exports)');
  } finally { directory.remove(); }
});

it('allows registration side effects and ordinary exported helpers', () => {
  const directory = temporaryDirectory('entry-policy-valid-');
  try {
    mkdirSync(join(directory.path, 'src/commands/fixture'), { recursive: true });
    writeFileSync(join(directory.path, 'src/commands/fixture/entry.ts'), 'import "./helper.js"; const word = "export"; register(word);');
    writeFileSync(join(directory.path, 'src/commands/fixture/helper.ts'), 'export const helper = 1;');
    expect(commandEntryErrors(directory.path, ['commands/fixture/entry.ts', 'commands/fixture/helper.ts'])).toEqual([]);
  } finally { directory.remove(); }
});
