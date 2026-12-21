import js from '@eslint/js';
import globals from 'globals';

const NODE_ONLY_MODULES = [
    'fs',
    'node:fs',
    'fs/promises',
    'node:fs/promises',
    'path',
    'node:path',
    'child_process',
    'node:child_process',
    'os',
    'node:os',
    'better-sqlite3',
    'hono',
    '@hono/node-server',
];

export default [
    {
        ignores: [
            'node_modules/**',
            'data/**',
            '.git/**',
            'frontend-dist/entry/**',
            'frontend-dist/css/**',
            'frontend-dist/fonts/**',
            'frontend-dist/img/**',
            'frontend-dist/static/**',
            'frontend-dist/js/chunk-vendors*',
            'frontend-dist/js/app.*',
            'frontend-dist/js/[0-9]*',
        ],
    },
    {
        files: ['functions/**/*.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'module',
            globals: {
                ...globals.serviceworker,
                ...globals.browser,
                caches: 'readonly',
                crypto: 'readonly',
                fetch: 'readonly',
                Headers: 'readonly',
                Request: 'readonly',
                Response: 'readonly',
                FormData: 'readonly',
                File: 'readonly',
                Blob: 'readonly',
                URL: 'readonly',
                URLSearchParams: 'readonly',
                TextEncoder: 'readonly',
                TextDecoder: 'readonly',
                AbortController: 'readonly',
                AbortSignal: 'readonly',
                ReadableStream: 'readonly',
                TransformStream: 'readonly',
                atob: 'readonly',
                btoa: 'readonly',
                console: 'readonly',
                setTimeout: 'readonly',
                clearTimeout: 'readonly',
                structuredClone: 'readonly',
            },
        },
        rules: {
            ...js.configs.recommended.rules,
            'no-unused-vars': 'off',
            'no-empty': 'off',
            'no-useless-escape': 'off',
            'no-control-regex': 'off',
            'no-constant-condition': 'off',
            'no-useless-assignment': 'off',
            'preserve-caught-error': 'off',
            'no-case-declarations': 'off',
            'no-unsafe-finally': 'off',
            'no-restricted-imports': ['error', {
                paths: NODE_ONLY_MODULES.map(name => ({
                    name,
                    message: 'Shared functions/ code must stay edge-runtime portable across Pages, Workers, and Docker.',
                })),
            }],
        },
    },
    {
        files: ['functions/api/fetchRes.js', 'functions/utils/storage/webdavAPI.js'],
        languageOptions: {
            globals: {
                process: 'readonly',
                Buffer: 'readonly',
            },
        },
    },
    {
        files: ['frontend-dist/js/browse-view.js', 'frontend-dist/js/user-space.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'module',
            globals: {
                ...globals.browser,
            },
        },
        rules: {
            ...js.configs.recommended.rules,
            'no-unused-vars': 'off',
            'no-empty': 'off',
        },
    },
    {
        files: ['test/**/*.js', 'test/**/*.mjs', 'scripts/**/*.mjs'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'module',
            globals: {
                ...globals.node,
                ...globals.mocha,
                ...globals.browser,
            },
        },
        rules: {
            ...js.configs.recommended.rules,
            'no-unused-vars': 'off',
            'no-empty': 'off',
            'no-control-regex': 'off',
            'no-useless-escape': 'off',
        },
    },
];
