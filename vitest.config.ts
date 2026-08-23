import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      obsidian: path.resolve(__dirname, "tests/mocks/obsidian.ts"),
    },
  },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
    globals: false,
    testTimeout: 20000,
    hookTimeout: 20000,
    // Timing-budget assertions (§10.1) need a quiet CPU: run files serially.
    fileParallelism: false,
    // The threads pool intermittently drops RPC ("Timeout calling
    // onTaskUpdate") under jsdom; forks are sturdier for this suite.
    pool: "forks",
  },
});
