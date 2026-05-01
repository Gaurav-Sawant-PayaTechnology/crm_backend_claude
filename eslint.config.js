import { defineConfig } from 'eslint/config';
import globals from 'globals';
import js from '@eslint/js';
import noUnreturnedResStatus from './eslint-rules/no-unreturned-res-status.js'; // ✅ Your custom rule

export default defineConfig([
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      custom: {
        rules: {
          'no-unreturned-res-status': noUnreturnedResStatus,
        },
      },
    },
    rules: {
      // ✅ Use base ESLint rule directly — no plugin prefix needed
      'no-unused-vars': 'warn',

      // ✅ Register your custom rule
      'custom/no-unreturned-res-status': 'error',
    },
    // ✅ Include JS recommended rules via the '@eslint/js' preset
    extends: [js.configs.recommended],
  },
]);
