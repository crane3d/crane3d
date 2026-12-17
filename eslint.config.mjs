import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';

export default [
    {
        ignores: [
            'backends/**',
            'external/**',
            'dist/**',
            'out/**',
            '.webpack/**',
            '.yarn/**',
            'node_modules/**',
        ],
    },
    {
        files: ['**/*.ts'],
        languageOptions: {
            parser: tsParser,
            ecmaVersion: 'latest',
            sourceType: 'module',
        },
        plugins: {
            '@typescript-eslint': tsPlugin,
        },
        rules: {
            // "no-floating-promises": 2
            'no-restricted-imports': ['error', {
                patterns: [{
                    group: ['three/examples/jsm/*'],
                    message: 'Use three/addons/*.js instead of three/examples/jsm/*.',
                }],
            }],
        },
    },
];
