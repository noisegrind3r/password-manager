import { defineConfig } from "vite";

/** The page script is injected with chrome.scripting, so it must be one self-contained IIFE. */
export default defineConfig({
  build: {
    target: "chrome120",
    outDir: "dist",
    emptyOutDir: false,
    lib: {
      entry: "src/page/entry.ts",
      formats: ["iife"],
      name: "pmPage",
      fileName: () => "page.js",
    },
  },
});
