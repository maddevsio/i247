// @ts-check

import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @typedef {Extract<Parameters<import('oxlint/plugins-dev').RuleTester['run']>[1], { create: unknown }>} Rule */
/** @typedef {Parameters<NonNullable<ReturnType<Rule['create']>['CallExpression']>>[0]['arguments'][number]} ImportArgument */

/** @type {Rule} */
const sideEffectEntry = {
  meta: {
    messages: { sideEffectOnly: 'Command entry must be side-effect-only (no exports).' },
  },
  create(context) {
    return {
      Program(program) {
        for (const node of program.body) {
          if (node.type.startsWith('Export') || node.type === 'TSExportAssignment') {
            context.report({ node, messageId: 'sideEffectOnly' });
          }
        }
      },
    };
  },
};

/** @type {Record<string, readonly string[]>} */
const dependencies = {
  github: ['github', 'platform', 'model'],
  config: ['config', 'github', 'platform', 'model'],
  output: ['output', 'config', 'github', 'platform', 'model'],
};
const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
const sourceRoot = fileURLToPath(new URL('../src/', import.meta.url));

/** @param {ImportArgument} node */
function literalPath(node) {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return undefined;
}

/** @type {Rule} */
const importDirection = {
  meta: {
    messages: {
      direction: '{{layer}} cannot import {{reference}}. Use a relative target in {{allowed}}.',
    },
  },
  create(context) {
    const file = relative(sourceRoot, context.filename);
    const layer = file.split(sep)[0];
    const allowed = dependencies[layer];
    return importVisitors((node, reference) => {
      const target = join(dirname(file), reference).split(sep)[0];
      if (!allowed.includes(target)) {
        context.report({ node, messageId: 'direction', data: { layer, reference, allowed: allowed.join(', ') } });
      }
    });
  },
};

/** @type {Rule} */
const noRuntimeToolsImport = {
  meta: {
    messages: { toolsImport: 'Runtime source cannot import repository tools: {{reference}}.' },
  },
  create(context) {
    const file = relative(repositoryRoot, context.filename);
    if (file.split(sep)[0] !== 'src') return {};
    return importVisitors((node, reference) => {
      const target = join(dirname(file), reference).split(sep)[0];
      if (target === 'tools') context.report({ node, messageId: 'toolsImport', data: { reference } });
    });
  },
};

/**
 * Check local literal specifiers. The repository has no import aliases.
 * @param {(node: ImportArgument, reference: string) => void} visit
 * @returns {ReturnType<Rule['create']>}
 */
function importVisitors(visit) {
  /** @param {ImportArgument | null | undefined} node */
  function check(node) {
    if (!node) return;
    const reference = literalPath(node);
    if (reference?.startsWith('.')) visit(node, reference);
  }
  return {
    ImportDeclaration: node => check(node.source),
    ExportNamedDeclaration: node => check(node.source),
    ExportAllDeclaration: node => check(node.source),
    ImportExpression: node => check(node.source),
    TSImportType: node => check(node.source),
    CallExpression: node => {
      if (node.callee.type === 'Identifier' && node.callee.name === 'require') check(node.arguments[0]);
    },
  };
}

export default {
  meta: { name: 'i247-structure' },
  rules: { 'side-effect-entry': sideEffectEntry, 'import-direction': importDirection, 'no-runtime-tools-import': noRuntimeToolsImport },
};
