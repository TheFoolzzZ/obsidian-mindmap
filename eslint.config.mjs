import obsidianmd from "eslint-plugin-obsidianmd";

export default [
  {
    ignores: [
      "node_modules/**",
      "main.js",
      "coverage/**",
      "docs/**",
      "esbuild.config.mjs",
      "vitest.config.ts",
    ],
  },
  ...obsidianmd.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: {
      parserOptions: {
        project: "./tsconfig.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Vitest suites execute under Node.js; fixture loading legitimately
    // uses fs/path/url and Buffer. Plugin runtime code keeps the full rule.
    files: ["tests/**/*.ts"],
    rules: {
      "obsidianmd/no-nodejs-modules": "off",
    },
    languageOptions: {
      globals: {
        Buffer: "readonly",
        process: "readonly",
      },
    },
  },
  {
    // The Obsidian mock intentionally mirrors dynamic view/lifecycle wiring
    // with dynamic dispatch and raw DOM construction; it is test
    // infrastructure, not plugin runtime code.
    files: ["tests/mocks/**"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "eslint-comments/disable-enable-pair": "off",
      "eslint-comments/no-restricted-disable": "off",
      "obsidianmd/prefer-create-el": "off",
    },
  },
];
