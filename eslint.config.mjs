import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";

// TypeScript files are type-checked by `tsc --noEmit` (npm run typecheck).
// ESLint here lints the plain-JavaScript tooling files in the repo.
export default defineConfig([
  globalIgnores(["dist/**", "node_modules/**", ".next/**", "src/**", "server.ts"]),
  js.configs.recommended,
  {
    files: ["scripts/**/*.cjs", "**/*.mjs"],
    languageOptions: {
      globals: {
        require: "readonly",
        process: "readonly",
        console: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        fetch: "readonly",
        URL: "readonly",
        Buffer: "readonly",
        __dirname: "readonly",
        module: "readonly",
        exports: "writable",
      },
    },
  },
]);
