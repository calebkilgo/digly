import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Lets tests import server modules: the @ alias, and server-only as a no-op.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
});
