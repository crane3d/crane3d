import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';

export default [
    {
        ignores: [
            'generate/templates/**',
            'lib/c3d/**',
            '!lib/c3d/enums.ts',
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
        },
    },
];
