import eslint from '@eslint/js';
import unicorn from 'eslint-plugin-unicorn';
import zod from 'eslint-plugin-zod';
import tseslint from 'typescript-eslint';

const typedRules = Object.fromEntries([
  'no-unsafe-argument',
  'no-unsafe-call',
  'no-unsafe-return',
  'no-unsafe-assignment',
  'no-unsafe-member-access',
].map(rule => [`@typescript-eslint/${rule}`, 'error']));

const zodRules = Object.fromEntries([
  'no-any-schema',
  'no-coerce-boolean',
  'no-conflicting-checks',
  'no-duplicate-schema-methods',
  'no-empty-custom-schema',
  'no-number-schema-with-finite',
  'no-number-schema-with-int',
  'no-number-schema-with-safe',
  'no-reshape-on-refined-object',
  'no-throw-in-refine',
  'no-transform-in-record-key',
  'prefer-top-level-string-formats',
].map(rule => [`zod/${rule}`, 'error']));

export default tseslint.config(
  { ignores: ['node_modules/**', 'dist/**', 'coverage/**', '.state/**'] },
  {
    files: ['**/*.ts'],
    extends: [eslint.configs.recommended, ...tseslint.configs.recommended],
    rules: {
      complexity: ['error', 15],
      'max-lines-per-function': ['error', { max: 60, skipBlankLines: true, skipComments: true }],
      'max-depth': ['error', 4],
      'max-lines': ['error', { max: 300, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: ['{src,tests}/**/*.ts'],
    plugins: { zod, unicorn },
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      'unicorn/prefer-switch': 'error',
      'unicorn/prefer-early-return': 'error',
      'unicorn/no-declarations-before-early-exit': 'error',
      'no-nested-ternary': 'error',
      ...zodRules,
    },
  },
  {
    files: ['src/**/*.ts'],
    rules: {
      ...typedRules,
    },
  },
  {
    files: ['src/adr/**/*.ts', 'src/bootstrap/**/*.ts', 'src/onboarding/**/*.ts', 'src/preflight/**/*.ts',
      'src/findings/**/*.ts', 'src/output/**/*.ts', 'src/quality/**/*.ts', 'src/runtime/**/*.ts', 'src/state/**/*.ts', 'src/throttle/**/*.ts'],
    plugins: { zod },
    rules: { 'zod/no-function-scoped-schema': 'error' },
  },
  {
    files: ['src/output/**/*.ts'],
    rules: {
      '@typescript-eslint/no-magic-numbers': ['error', { ignore: [-1, 0, 1], ignoreEnums: true, ignoreArrayIndexes: true }],
    },
  },
);
