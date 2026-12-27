import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

const ci = process.env.CI === "true" || process.env.CI === "1";

export default defineConfig({
  test: {
    include: ["src/**/__tests__/**/*.test.ts"],
    // Vitest's default is one worker per core minus one in run mode (23 on a
    // 24-core Mac) and half the cores in watch mode. Several agents run this
    // suite at once on one machine, so a local run takes at most 4 and never
    // more than half the cores, which is at or below the default in both
    // modes. CI keeps the default. VITEST_MAX_WORKERS=<n> overrides all of
    // this; vitest reads it itself.
    maxWorkers: ci ? undefined : Math.min(4, Math.max(1, Math.floor(availableParallelism() / 2))),
  },
});
