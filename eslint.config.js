/**
 * Lint rules for both halves.
 *
 * The repository conventions this file enforces mechanically: type-only imports
 * are explicit, no 'any', every file ends with one newline, and the browser half
 * never writes to the console (it reports through the card).
 */
import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['lib/**', 'node_modules/**', 'harness/*.png', 'harness/react-platform.js'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      eqeqeq: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-console': 'error',
      'no-trailing-spaces': 'error',
      'eol-last': ['error', 'always'],
      'object-shorthand': ['error', 'always'],
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports', fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // Repository rule: an 'as unknown' cast hides a type that should have been modeled.
      'no-restricted-syntax': ['error', {
        selector: "TSAsExpression > TSUnknownKeyword",
        message: 'Model the type instead of casting through unknown.',
      }],
    },
  },
  {
    files: ['tests/**/*.mjs', 'scripts/**/*.mjs', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node } },
    rules: { 'no-console': 'off' },
  },
)
