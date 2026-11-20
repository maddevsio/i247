import eslint from '@eslint/js';
import unicorn from 'eslint-plugin-unicorn';
import zod from 'eslint-plugin-zod';
import tseslint from 'typescript-eslint';

const typedRules = Object.fromEntries([
  'no-floating-promises',
  'no-unsafe-argument',
  'no-unsafe-call',
  'no-unsafe-return',
  'no-unsafe-assignment',
  'no-unsafe-member-access',
  'only-throw-error',
].map(rule => [`@typescript-eslint/${rule}`, 'error']));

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
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      'unicorn/prefer-switch': 'error',
      'zod/no-any-schema': 'error',
      'zod/no-coerce-boolean': 'error',
      'zod/no-conflicting-checks': 'error',
    },
  },
  {
    files: ['src/**/*.ts'],
    plugins: { unicorn },
    rules: {
      ...typedRules,
      'unicorn/prefer-early-return': 'error',
      'unicorn/no-declarations-before-early-exit': 'error',
    },
  },
  {
    files: [
      'src/adr/**/*.ts', 'src/board/**/*.ts', 'src/capacity/**/*.ts', 'src/findings/**/*.ts',
      'src/github/**/*.ts', 'src/native/**/*.ts', 'src/output/**/*.ts', 'src/publication/**/*.ts',
      'src/quality/**/*.ts', 'src/runtime/**/*.ts',
      'src/state/**/*.ts', 'src/throttle/**/*.ts',
    ],
    rules: { 'no-nested-ternary': 'error' },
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
