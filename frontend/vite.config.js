import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Builds into ../docs so GitHub Pages can serve it from the main branch (/docs folder).
// Relative base lets the site work at any path, such as /leadatlas/.
export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../docs",
    emptyOutDir: true,
  },
});
