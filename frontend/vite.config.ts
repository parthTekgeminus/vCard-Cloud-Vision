import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  base: "/",
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg"],
      manifest: {
        name: "vCard",
        short_name: "vCard",
        description: "Scan a visiting card and turn it into a contact.",
        theme_color: "#12141a",
        background_color: "#12141a",
        display: "standalone",
        start_url: "/",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
        ]
      },
      devOptions: {
        enabled: true
      },
      workbox: {
        // Cache the app shell; API calls (card-jobs) are deliberately NOT
        // cached here since drafts must always come from the server.
        globPatterns: ["**/*.{js,css,html,svg,png,ico}"]
      }
    })
  ],
  server: {
    proxy: {
      "/api": "http://localhost:8000"
    }
  }
});
