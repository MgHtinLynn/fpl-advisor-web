import { defineConfig } from "vitest/config";

// "@/" imports (app/ routes use them) resolve from tsconfig paths.
export default defineConfig({ resolve: { tsconfigPaths: true } });
