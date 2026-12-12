const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  { ignores: ['node_modules/', '.e2e-build/', 'test-results/', 'playwright-report/', 'bench/results/'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'script', globals: { ...globals.browser, ...globals.webextensions, ...globals.serviceworker, ...globals.node, chrome: 'readonly' } },
    rules: { 'no-empty': ['error', { allowEmptyCatch: false }], 'no-unused-vars': ['error', { caughtErrors: 'none' }] }
  }
];
