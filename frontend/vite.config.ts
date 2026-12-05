import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// A design preview of the app with shadcn/ui + Magic UI. With the backend on :8000, /api is proxied to it;
// without it, the page falls back to bundled seed data and a browser-side mock analysis.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8000" },
  },
})
