import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // GitHub's 2-core runner generates the procedural texture plates far slower than a
    // workstation, and vitest runs test files in parallel. The 5 s / 10 s defaults turned
    // that load into false failures, so give CPU-bound work a realistic ceiling.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
