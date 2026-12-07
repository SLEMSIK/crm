import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    // Каждый файл — отдельный процесс со своей временной базой.
    pool: 'forks',
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
