import js from '@eslint/js';
import globals from 'globals';
export default [
  { ignores: ['node_modules', 'apps/web/dist', 'apps/web/.astro', 'server/migrations', 'server/static', 'test-results', '.data'] },
  js.configs.recommended,
  { files: ['**/*.js', '**/*.mjs'], languageOptions: { ecmaVersion: 2025, sourceType: 'module', globals: { ...globals.node } },
    rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }], eqeqeq: ['error', 'always'], 'no-empty': ['error', { allowEmptyCatch: true }], 'no-eval': 'error', 'no-implied-eval': 'error' } },
  { files: ['tests/e2e/**/*.js', 'tests/standalone/browser.check.mjs', 'apps/admin/public/**/*.js', 'apps/web/src/scripts/**/*.js'], languageOptions: { globals: { ...globals.browser } } },
];
