import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

const ci = process.env.CI === "true" || process.env.CI === "1";

export default defineConfig({
  test: {
    include: ["src/**/__tests__/**/*.test.ts"],
    // Vitest starts one worker per core minus one by default: 23 on a 24-core
    // Mac. Several agents run this suite at once on one machine, so a local run
    // takes at most 4, and fewer on a machine with fewer cores. CI keeps the
    // default. VITEST_MAX_WORKERS=<n> overrides both; vitest reads it itself.
    maxWorkers: ci ? undefined : Math.min(4, Math.max(1, availableParallelism() - 1)),
  },
});
