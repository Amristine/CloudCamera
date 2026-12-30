# Cloudora

**Capture without limits.**

Cloudora is a mobile-first cloud camera designed to keep recording when a phone is running low on storage. It records video, uploads media reliably, temporarily queues data when connectivity is interrupted, and lets users access their recordings later.

> **MVP status:** Native camera preview and an experimental 30-second segmented local-recording prototype are implemented. Cloud uploads and automatic offline recovery are not implemented yet.

## Product goal

Make it easier to capture important moments without relying on large amounts of free local phone storage.

## MVP scope

1. Native mobile camera with 1080p / 30 FPS as the initial target.
2. Continuous recording with safely managed media segments.
3. Durable local upload queue for segments that have not reached the cloud.
4. Resumable/retryable uploads when connectivity returns.
5. Cloud video library with playback and original-file download.

## Technology

- **Mobile:** React Native + TypeScript + Expo development build
- **Camera:** VisionCamera v5 (AVFoundation on iOS, CameraX on Android)
- **Local file storage:** react-native-fs (app-private documents directory)
- **Authentication and metadata:** Supabase Auth + PostgreSQL
- **Upload API:** Node.js + Express in `server/` (Supabase token verification + R2 presigned URLs)
- **Object storage:** Cloudflare R2
- **Web dashboard:** Next.js
- **Hosting:** Vercel

## Cloud upload setup

The mobile app uses Supabase email/password authentication. The upload API in `server/` verifies the user's access token, creates a user-scoped R2 presigned PUT URL, and verifies the uploaded object's size before the app marks a segment as verified.

1. Create a Supabase project and enable email/password authentication.
2. Create a private Cloudflare R2 bucket and an R2 API token scoped to that bucket with Object Read & Write permission.
3. Copy `server/.env.example` to `server/.env` and set the Supabase URL/anon key plus the R2 account ID, access key, secret key, and bucket name.
4. Deploy the Node API from the `server/` directory to a Node-compatible host and set those server environment variables there.
5. Copy the root `.env.example` to `.env` and set the public Supabase URL, public anon key, and deployed upload API URL.
6. Rebuild the native app after changing Expo public environment variables.

Never put R2 access keys or a Supabase service-role key in the mobile app. The app only receives short-lived, object-specific presigned upload URLs.

The mobile uploader uses React Native FS binary-stream PUT uploads. It only removes a local segment after the API confirms the object exists in R2 with the expected byte size and the local manifest is marked `verified`.

## Local setup

### Requirements

- Node.js 22.13 or newer
- Android Studio with an Android SDK and emulator, or a physical Android device with USB debugging enabled
- JDK and Android environment configured as described in the [React Native environment setup](https://reactnative.dev/docs/set-up-your-environment)

### Install and run on Android

```bash
npm install
npx expo install --check
npx expo prebuild
npx expo run:android
```

VisionCamera contains native code. **Expo Go is not supported**; use a development build generated with prebuild/native run commands. After installing or changing native dependencies, rebuild the app.

To run the TypeScript check:

```bash
npm run typecheck
```

## Current implementation

- Expo app entry point and Cloudora app configuration.
- Supabase email/password sign-up and sign-in screen with persisted mobile sessions.
- Camera and microphone permission descriptions for Android and iOS.
- VisionCamera v5 camera preview with camera and microphone permission handling.
- Local video recording in automatically finalized 30-second files using VisionCamera recorder `maxDuration`.
- A JSON manifest in the app-private documents directory records completed segment paths, sizes, sequence numbers, and upload states.
- A local queue scanner can recover pending, failed, or interrupted-upload segments from manifests after an app restart.
- Segment deletion is guarded: the storage helper refuses to delete a file unless its manifest state is `verified`.
- 1080p / 30 FPS recording target (actual negotiated resolution depends on device capabilities).
- Segmentation is experimental: restarting a recorder may introduce a short gap. It must be measured on physical devices before being treated as continuous capture.
- R2 presigned upload API and mobile upload queue are implemented in code but require Supabase/R2 credentials and a deployed API before end-to-end use.
- Automatic upload is attempted after each completed segment and when network connectivity returns; a manual retry button is also available.
- Cloud queue retries run while the app is active and on connectivity restoration; they are not a guaranteed OS background task. Media stitching and complete playback are not implemented yet.

## Reliability principles

- Never delete a local segment until the cloud has confirmed it is durably stored and verified.
- Use stable recording and segment IDs so retries are idempotent.
- Keep recording and uploading as separate concerns.
- Persist queue state so the app can recover after process termination where the OS permits.
- Surface low-storage, offline, upload-failed, and interrupted-recording states clearly.
- Do not promise zero local storage: camera capture and offline buffering require writable local space.
- Respect Android and iOS camera, background execution, and upload lifecycle restrictions.

## Initial development milestones

- [ ] Run the camera preview on a physical Android device.
- [x] Add native camera recording controls and local file output.
- [ ] Run and validate native camera recording on a physical Android device.
- [ ] Confirm supported codec/container and resolution on test devices.
- [x] Add an experimental 30-second segment recorder and local manifest.
- [ ] Measure gaps/audio continuity between segments on physical devices.
- [ ] Decide whether to keep recorder rotation or build a native segmented muxer.
- [x] Implement persistent local segment queue scanning and upload-state transitions.
- [ ] Connect the queue to an authenticated upload worker and R2 presigned URLs.
- [ ] Upload segments to R2 using short-lived, scoped upload authorization.
- [ ] Resume failed/pending uploads and verify server-side checksums.
- [ ] Store recording/segment metadata in Supabase with Row Level Security.
- [ ] Reconstruct or package complete recordings and test playback.
- [ ] Build the recording library and download flow.
- [ ] Test low-storage, airplane-mode, process-kill, and app-relaunch scenarios.

## Architecture notes

The first proof of concept should validate the hardest part before adding product UI: capture a continuous recording, safely produce uploadable segments, survive a network interruption, resume uploads, and reconstruct a playable recording.

Do not assume periodic recorder callbacks are standalone MP4 files. Segment/container behavior must be verified for the chosen native recording pipeline. The implementation may need fragmented MP4 or a final remux/package step to avoid gaps and preserve audio/video timing.

## Technical references

- [React Native getting started](https://reactnative.dev/docs/getting-started)
- [Expo development builds](https://docs.expo.dev/develop/development-builds/introduction/)
- [VisionCamera getting started](https://visioncamera.margelo.com/docs)

## Repository

This repository is the source of truth for Cloudora's implementation, technical decisions, and MVP progress.
