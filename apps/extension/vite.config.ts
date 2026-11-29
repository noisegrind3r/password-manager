import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: "chrome120",
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: "popup.html",
        options: "options.html",
        inline: "inline.html",
        offscreen: "offscreen.html",
        background: "src/background/index.ts",
      },
      output: {
        entryFileNames: (c) =>
          c.name === "background" ? "background.js" : "assets/[name]-[hash].js",
      },
    },
  },
});
