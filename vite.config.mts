import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

/**
 * Vite config for the React SPA.
 * In development the app runs on :5173 and proxies API + Socket.IO
 * requests to the Express backend on :3001 (see package.json scripts).
 * In production Express serves the built `dist/` folder directly.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(process.cwd(), "src"),
    },
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: true,
    proxy: {
      // WebSocket upgrade for Socket.IO (path /api/socket) must come first.
      "/api/socket": { target: "http://localhost:3001", ws: true },
      "/api": "http://localhost:3001",
      "/campaign": "http://localhost:3001",
      "/webhook": "http://localhost:3001",
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
