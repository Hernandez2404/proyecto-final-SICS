import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// En produccion Nginx sirve dist/ en "/" y proxea /api/* hacia FastAPI (mismo origen).
// En desarrollo, Vite reenvia /api hacia el backend local en el puerto 8000.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // El explorador 3D (Three.js, ~620 kB / 156 kB gzip) es un chunk aparte que solo se
    // descarga al abrir "Espacio vectorial"; el resto de la app queda por debajo de 300 kB.
    chunkSizeWarningLimit: 700,
  },
});
