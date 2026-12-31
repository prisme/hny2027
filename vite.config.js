import { defineConfig } from 'vite'

// deux pages : la carte (index.html) et la route /billie-jean (billie-jean.html) — même app,
// même bundle, seul le manifeste du morceau change (src/main.js le choisit sur location.pathname).
export default defineConfig({
  build: {
    rollupOptions: {
      input: { main: 'index.html', billie: 'billie-jean.html' },
    },
  },
})
