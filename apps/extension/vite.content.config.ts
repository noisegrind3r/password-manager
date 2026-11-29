import { defineConfig } from "vite";

/** The content script is declared in the manifest and must be one self-contained IIFE. */
export default defineConfig({
  build: {
    target: "chrome120",
    outDir: "dist",
    emptyOutDir: false,
    lib: {
      entry: "src/content/index.ts",
      formats: ["iife"],
      name: "pmContent",
      fileName: () => "content.js",
    },
  },
});
