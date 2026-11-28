import { defineConfig } from "vite";

// Site com várias páginas: a inicial e as páginas legais (geradas por scripts/legais.mjs).
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: "index.html",
        ral: "resolucao-alternativa-de-litigios/index.html",
        termos: "termos-e-condicoes/index.html",
        privacidade: "politica-de-privacidade/index.html",
        cookies: "politica-de-cookies/index.html",
      },
    },
  },
});
