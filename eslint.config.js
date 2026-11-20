import eslint from '@eslint/js';
import unicorn from 'eslint-plugin-unicorn';
import zod from 'eslint-plugin-zod';
import tseslint from 'typescript-eslint';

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
    files: ['src/**/*.ts'],
    plugins: { unicorn },
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      'unicorn/prefer-early-return': 'error',
      'unicorn/prefer-switch': 'error',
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
