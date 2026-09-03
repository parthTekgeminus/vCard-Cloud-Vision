import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import tailwindcss from '@tailwindcss/vite';
// import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig({
  base: "/",
  envPrefix: ["VITE_", "DEV_"],
  plugins: [
    react(),
    tailwindcss(),
    // basicSsl(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: [
        "vcard-logo.svg",
        "jsgif.png",
        "jsgbnf.png",
        "icons/apple-touch-icon.png",
        "icons/icon-192.png",
        "icons/icon-512.png",
        "icons/icon-maskable-512.png"
      ],
      manifest: {
        id: "bizscan-pwa",
        name: "BizScan - Visiting Card Scanner",
        short_name: "BizScan",
        description: "Smart visiting card scanner with AI OCR and digital contact management.",
        theme_color: "#FACE1D",
        background_color: "#fafafa",
        display: "standalone",
        orientation: "portrait-primary",
        start_url: "/",
        scope: "/",
        categories: ["business", "productivity", "utilities"],
        icons: [
          {
            src: "/icons/icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any"
          },
          {
            src: "/icons/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any"
          },
          {
            src: "/icons/icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable"
          }
        ]
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"]
      }
    })
  ],
  server: {
    // https: true,
    proxy: {
      "/api": "http://localhost:8000"
    }
  }
});
