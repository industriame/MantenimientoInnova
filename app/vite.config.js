import { readdirSync, readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/* Archivos que pdf.js pide en tiempo de ejecución para comprimir PDF:
   se copian del paquete al publicar, sin guardarlos en el repositorio. */
const recursosPdf = () => ({
  name: "recursos-pdfjs",
  apply: "build",
  generateBundle() {
    for (const carpeta of ["wasm", "standard_fonts"]) {
      const origen = new URL(`./node_modules/pdfjs-dist/${carpeta}/`, import.meta.url);
      for (const nombre of readdirSync(origen)) {
        this.emitFile({ type: "asset", fileName: `pdfjs/${carpeta}/${nombre}`, source: readFileSync(new URL(nombre, origen)) });
      }
    }
  },
});

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), recursosPdf()],
  server: {
    proxy: {
      // PostgREST local → http://localhost:3000
      "/rest": {
        target: process.env.POSTGREST_URL || "http://127.0.0.1:3000",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/rest/, ""),
      },
    },
  },
});
