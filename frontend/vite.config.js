import process from 'node:process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// The end-to-end tests run their own backend on another port.
const apiTarget = process.env.API_PROXY_TARGET || 'http://localhost:3000'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'Groceries',
        short_name: 'Groceries',
        description: 'Shared grocery list with recipes and smart categorization',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        display: 'standalone',
        scope: '/',
        start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallbackDenylist: [/^\/api\//],
        // No runtime caching of /api: the app keeps its own copy of the list
        // in IndexedDB and falls back to it when offline. A service-worker
        // cache of GET answers used to step in whenever the network took
        // more than 5 seconds, handing the app a copy up to a day old as if
        // it were fresh, which put back deleted items and unticked ticked ones.
      },
    }),
  ],
  server: {
    host: true,
    proxy: {
      '/api': apiTarget,
      '/health': apiTarget,
    },
  },
})
