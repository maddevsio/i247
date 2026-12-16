import { RuleTester } from 'oxlint/plugins-dev';
import { describe, it } from 'vitest';
import { fileURLToPath } from 'node:url';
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

const configFile = 'src/config/config.ts';
const outputFile = 'src/output/render.ts';
const configTargets = /Use a relative target in config, github, platform, model\./;
const outputTargets = /Use a relative target in output, config, github, platform, model\./;
const forbiddenImports = [
  ['src/github/nested/read.ts', 'import "../../model/../output/missing.js";',
    'github cannot import ../../model/../output/missing.js. Use a relative target in github, platform, model.'],
  [configFile, 'import type { Task } from "../task/task.js";', configTargets],
  [configFile, 'type TaskModule = typeof import("../task/task.js");', configTargets],
  [configFile, 'export { board } from "../board/board.js";', configTargets],
  [outputFile, 'export * from "../task/task.js";', outputTargets],
  [outputFile, 'import("../ci/ci.js");', outputTargets],
  [outputFile, 'import(`../task/fetch.js`);', outputTargets],
  [outputFile, 'require("../delivery/delivery.js");', outputTargets],
] as const;

new RuleTester({ cwd: fileURLToPath(new URL('../', import.meta.url)) }).run('import-direction', plugin.rules['import-direction'], {
  valid: [
    {
      filename: 'src/github/nested/read.ts',
      code: [
        'import "../local.js";',
        'import type { Data } from "../../output/../model/missing.js";',
        'import "node:fs";',
        'export const value = 1;',
        'read("../../output/render.js");',
        'obj.require("../../output/render.js");',
        'require();',
        'require(42);',
        'import(`../../output/${value}.js`);',
      ].join('\n'),
    },
    { filename: configFile, code: 'import "../github/read.js";' },
    { filename: outputFile, code: 'export * from "../config/config.js";' },
  ],
  invalid: forbiddenImports.map(([filename, code, message]) => ({
    filename,
    code: `\n${code}`,
    errors: [{ line: 2, message }],
  })),
});

const update = 'src/runtime/update.ts';
const pack = '../../tools/release/pack.js';
new RuleTester({ cwd: fileURLToPath(new URL('../', import.meta.url)) }).run(
  'no-runtime-tools-import', plugin.rules['no-runtime-tools-import'], {
    valid: [
      { filename: update, code: 'import "../release/version.js"; import "../../tools-extra/helper.js";' },
      { filename: 'tools/release/verify.ts', code: 'import "../../src/release/version.js";' },
    ],
    invalid: [
      [update, `import "${pack}";`],
      [update, `import type { Pack } from "${pack}";`],
      [update, `type Pack = typeof import("${pack}");`],
      [update, `export { pack } from "${pack}";`],
      ['src/runtime/nested/read.ts', 'export * from "../../../tools/release/pack.js";'],
      [update, `import("${pack}");`],
      [update, `require("${pack}");`],
    ].map(([filename, code]) => ({ filename, code, errors: [{ messageId: 'toolsImport' }] })),
  },
);
