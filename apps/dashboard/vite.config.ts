/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Dev only: /api/* goes to the Express server, so the browser sees one origin
    // and you avoid CORS setup while developing. In production the server serves both.
    proxy: { "/api": "http://localhost:4000" },
  },
  // npm test: a stand-in browser page, so the cards can be rendered and clicked without a real browser.
  test: { environment: "happy-dom" },
});
