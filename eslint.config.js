import eslint from '@eslint/js';
import unicorn from 'eslint-plugin-unicorn';
import zod from 'eslint-plugin-zod';
import tseslint from 'typescript-eslint';

const zodRules = Object.fromEntries([
  'no-any-schema',
  'no-coerce-boolean',
  'no-conflicting-checks',
  'no-duplicate-schema-methods',
  'no-empty-custom-schema',
  'no-native-enum',
  'no-number-schema-with-finite',
  'no-number-schema-with-int',
  'no-number-schema-with-safe',
  'no-number-schema-with-step',
  'no-promise-schema',
  'no-reshape-on-refined-object',
  'no-schema-with-is-nullable',
  'no-schema-with-is-optional',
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
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      'unicorn/prefer-switch': 'error',
      'unicorn/prefer-early-return': 'error',
      'unicorn/no-declarations-before-early-exit': 'error',
      'no-nested-ternary': 'error',
      ...zodRules,
      'zod/no-function-scoped-schema': 'error',
      'zod/consistent-schema-output-type-style': ['error', { style: 'infer' }],
    },
  },
  {
    files: ['src/**/*.ts'],
    rules: {
      '@typescript-eslint/no-magic-numbers': ['error', { ignore: [-1, 0, 1], ignoreEnums: true, ignoreArrayIndexes: true }],
    },
  },
);
