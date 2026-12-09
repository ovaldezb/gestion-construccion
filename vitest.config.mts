import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['tests/**/*.test.ts'],
        globalSetup: ['tests/global-setup.ts'],
        setupFiles: ['tests/setup.ts'],
        // Todas las suites comparten un solo Mongo en memoria
        fileParallelism: false,
        testTimeout: 30_000,
        hookTimeout: 120_000,
    },
});
