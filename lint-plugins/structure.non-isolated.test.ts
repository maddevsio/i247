import { RuleTester } from 'oxlint/plugins-dev';
import { describe, it } from 'vitest';
import plugin from './structure.mjs';

RuleTester.describe = describe;
RuleTester.it = it;

new RuleTester().run('side-effect-entry', plugin.rules['side-effect-entry'], {
  valid: [
    'import "./helper.js"; const word = "export"; register(word);',
    { code: 'declare namespace API { export type Result = string; }', filename: 'entry.ts' },
  ],
  invalid: [
    'export const unused = 1;', 'export function unused() {}', 'export class Unused {}',
    'export type Unused = string;', 'export { unused } from "./helper.js";',
    'export * from "./helper.js";', 'export default 1;', 'export default function unused() {}',
    'export = handler;',
  ].map(code => ({ code, filename: 'entry.ts', errors: [{ messageId: 'sideEffectOnly' }] })),
});
