import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  cacheDir: process.env.CALENDAR_VITE_CACHE_DIR,
  test: { setupFiles: ["./tests/setup.ts"] },
  server: { proxy: { "/api": process.env.CALENDAR_API_ORIGIN ?? "http://127.0.0.1:8000" } },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
});
