import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Claude Code's worktrees: other checkouts, with their own builds
    ".claude/**",
    // Telegram's own code (scripts/telegram-script.mjs)
    "public/telegram-web-app.js",
  ]),
]);

export default eslintConfig;
