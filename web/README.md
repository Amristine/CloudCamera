# Cloudora PWA

This is the browser/PWA client, kept separate from the existing Expo mobile app.

## Run locally

```bash
cd web
npm install
npm run dev
```

## Build

```bash
npm run build
npm run preview
```

The Vite PWA plugin generates the web app manifest and service worker during production builds. The app must be served over HTTPS (localhost is also allowed) for installation and service-worker features.

Camera recording, browser-specific file persistence, authentication, and the existing signed R2 upload flow still need to be connected. The native VisionCamera and react-native-fs implementations are not used by this web client.
