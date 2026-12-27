import { availableParallelism } from "node:os";
import { configDefaults, defineConfig } from "vitest/config";

const ci = process.env.CI === "true" || process.env.CI === "1";

// The same rules the vitest CLI uses to choose between watch and run.
function watching(args: string[]): boolean {
  if (args.includes("--no-watch") || args.includes("--watch=false")) return false;
  if (args.includes("--watch") || args.includes("-w") || args.includes("--watch=true")) return true;
  if (args[0] === "watch" || args[0] === "dev") return true;
  if (args[0] === "run" || args.includes("--run")) return false;
  return configDefaults.watch;
}

const capped = !ci && !watching(process.argv.slice(2));

export default defineConfig({
  test: {
    include: ["src/**/__tests__/**/*.test.ts"],
    // In run mode vitest starts one worker per core minus one: 23 on a 24-core
    // Mac. Several agents run this suite at once on one machine, so a local run
    // takes at most 4, and fewer on a machine with fewer cores. Watch mode and
    // CI keep vitest's defaults. VITEST_MAX_WORKERS=<n> overrides all of this;
    // vitest reads it itself.
    maxWorkers: capped ? Math.min(4, Math.max(1, availableParallelism() - 1)) : undefined,
  },
});
