Drop two PNG icons here before building for install/production:
  icon-192.png  (192x192)
  icon-512.png  (512x512)
These are referenced by vite.config.ts's manifest. Without them the app
still runs, but Lighthouse's PWA installability audit will flag missing icons.
