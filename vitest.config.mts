import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// "@/" imports (app/ routes use them) resolve from tsconfig paths.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    // Only the source folders: .next/, .open-next/ and .wrangler/ hold built copies.
    include: ["{lib,app,components}/**/*.test.ts"],
    // `import "server-only"` throws outside React's server condition; tests take its server build.
    alias: { "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)) },
    coverage: {
      provider: "v8",
      include: ["lib/**/*.ts", "app/api/**/*.ts"],
      exclude: ["**/*.test.ts", "lib/database.types.ts", "lib/fixtures/**"],
      reporter: ["text", "json-summary"],
      // Set to the measured floor: raise it when coverage goes up, never lower it.
      thresholds: { lines: 92, branches: 81, functions: 91, statements: 91 },
    },
  },
});
