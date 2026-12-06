import { defineConfig } from "vitest/config";

export default defineConfig({
  // O build esvazia o dist do motor (sem isso os bundles de hash antigo se acumulam e entram no binário) e
  // devolve o .gitkeep que o go:embed e o git precisam: ele vive em public/, que o vite copia para o outDir
  // depois de esvaziá-lo. Assim `npm run build` sozinho deixa o git limpo (achado C-P3-8).
  publicDir: "public",
  build: {
    outDir: "../motor/internal/web/dist",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": { target: "http://127.0.0.1:7681", ws: true },
    },
  },
  test: {
    environment: "node",
  },
});
