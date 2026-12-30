import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/unit/**/*.test.js', 'tests/integration/**/*.test.js', 'tests/security/**/*.test.js'], fileParallelism: false, testTimeout: 20000, hookTimeout: 30000 } });
