import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/__tests__/**/*.test.ts"],
    // Vitest starts one worker per core minus one by default: 23 on a 24-core
    // Mac. Several agents run this suite at once on one machine, so a local run
    // takes 4. CI keeps the default. VITEST_MAX_WORKERS=<n> overrides both;
    // vitest reads it itself.
    maxWorkers: process.env.CI ? undefined : 4,
  },
});
