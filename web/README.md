# Cloudora PWA

This is the browser/PWA client, kept separate from the existing Expo mobile app.

## Run locally

```bash
cd web
npm install
cp .env.example .env.local
npm run dev
```

Set `VITE_GOOGLE_CLIENT_ID` in `.env.local` to a Google OAuth 2.0 **Web application** client ID. Never put a Google client secret in this browser app.

## Google Drive setup

1. Create or select a project in Google Cloud Console.
2. Enable the Google Drive API.
3. Configure the OAuth consent screen and add your test users while the app is in testing.
4. Create an OAuth client ID with application type **Web application**.
5. Add your deployed PWA origin (for example, `https://your-domain.example`) and local origin (for example, `http://localhost:5173`) to Authorized JavaScript origins.
6. Put the client ID in `VITE_GOOGLE_CLIENT_ID` in your local environment and in the Vercel environment variables for the `web` project, then redeploy.

Cloudora requests the `drive.file` scope, which limits access to files created by or explicitly opened with Cloudora. It creates a `Cloudora` folder in the connected user's Drive and uploads selected local recording segments there. Google access tokens are held in memory only; users may need to reconnect after a reload or token expiry.

## Build

```bash
npm run build
npm run preview
```

The Vite PWA plugin generates the web app manifest and service worker during production builds. The app must be served over HTTPS (localhost is also allowed) for installation and service-worker features.

## Current storage behavior

- Browser recordings are saved locally in IndexedDB first.
- Users can connect Google Drive and upload individual saved segments.
- The existing native Expo app retains its Cloudflare R2 upload path.
- The PWA's Cloudora Cloud (R2) upload integration is not yet connected; local recordings are not automatically backed up to R2.
- Google Drive uploads require the OAuth client ID configuration above. No Google client secret belongs in the PWA.
