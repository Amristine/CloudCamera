# Cloudora — MVP technical plan

## Architecture

```text
React Native app (TypeScript)
  ├─ Native camera / recording pipeline
  ├─ Segment manager
  ├─ Persistent local queue (SQLite metadata + app-private media files)
  ├─ Upload worker / retry policy
  └─ Supabase session
          |
          | request short-lived upload authorization
          v
Node.js API / server routes
          |
          ├─ Supabase PostgreSQL (recordings + segment metadata)
          └─ Cloudflare R2 (video objects)
          
Next.js web dashboard
  └─ Lists recordings, plays completed media, downloads originals
```

## Data model (initial proposal)

### recordings
- id: UUID
- user_id: UUID
- status: recording | uploading | upload_pending | processing | completed | failed
- started_at, ended_at
- duration_ms
- width, height, frame_rate
- created_at

### recording_segments
- id: UUID
- recording_id: UUID
- sequence_number: integer
- object_key: text
- duration_ms
- byte_size
- checksum
- status: pending | uploading | uploaded | verified | failed
- created_at

Enable RLS on exposed tables. Every query and policy must enforce ownership through the authenticated user, not client-supplied user IDs.

## Cloud upload implementation

- `server/` contains a Node.js/Express API that validates Supabase access tokens with Auth.
- The API signs 10-minute, object-specific R2 PUT URLs. Object keys are generated from the authenticated user ID, recording ID, and segment sequence.
- The completion endpoint checks the R2 object with HEAD and verifies the expected byte size before returning a verified result.
- The mobile app persists Supabase sessions, supports email/password sign-up and sign-in, and uploads local MP4 files as raw binary PUT requests using React Native FS.
- Completed segments trigger uploads when configured; NetInfo connectivity events retry queued segments after the network returns, and a manual sync action is available.
- Local segment files are only deleted after R2 verification and a successful local manifest update to `verified`.
- End-to-end upload is not yet tested; R2 credentials, Supabase project configuration, and API deployment are required. Retries currently run while the app is active, not as a guaranteed background job after the app is killed.

## Current implementation status

- Expo / React Native TypeScript application scaffold is in place.
- VisionCamera v5 preview and local start/stop recording controls are implemented in the app screen.
- Recording target is 1920×1080 at 30 FPS with audio; devices may negotiate a lower supported configuration.
- The camera screen now rotates VisionCamera recorders at a 30-second `maxDuration` boundary. Each completed MP4 is saved under the app-private documents directory.
- `src/lib/segmentStore.ts` writes a JSON manifest containing each completed segment's sequence, path, byte size, timestamp, and upload status.
- The local queue scanner recovers pending, failed, and interrupted-upload entries from recording manifests.
- A guarded delete helper only removes a segment after its manifest status has been set to `verified`.
- This is an experimental segmented-recording prototype, not yet proven gapless. Each recorder is finalized before the next starts, so transitions may introduce dropped frames or audio gaps.
- Cloud upload, retry processing, playback stitching, and offline recovery are not implemented.

## Upload protocol

1. Create a recording metadata row.
2. Native recorder rotates through finalized 30-second MP4 segments (prototype only; transition gaps must be measured).
3. Persist each segment and its queue metadata locally before attempting upload. (Local queue scanner and state transitions are implemented; the uploader is pending.)
4. Request a short-lived, object-specific upload URL from the trusted backend.
5. Upload directly to R2; do not proxy large video bodies through the app server.
6. Confirm the upload with object size and checksum.
7. Mark segment verified in the backend and local queue.
8. Only then delete the local segment.
9. On reconnect/relaunch, reconcile local pending segments with backend state and retry idempotently.
10. Mark the recording complete only after all expected segments are verified and media packaging/playback checks pass.

## Important constraints and risks

- A fixed local buffer cap cannot guarantee unlimited offline recording. Buffer demand grows with recording bitrate and outage duration.
- Never remove an unverified segment to make room. Warn the user and apply an explicit safe stop policy if local storage approaches a critical threshold.
- OS background restrictions mean continuous camera recording while backgrounded is not guaranteed, particularly on iOS.
- Periodic data chunks are not necessarily independently playable MP4 files. Validate timestamps, keyframes, audio continuity, codec/container compatibility, and final assembly.
- Avoid very short recorder rotations; the current 30-second rotation is a testable prototype and may still introduce gaps and initialization overhead.
- Start Android-first for the technical proof of concept, while keeping platform-specific camera and file handling behind interfaces.

## Test matrix

- Stable Wi-Fi throughout a recording.
- Network loss for 30 seconds, 5 minutes, and longer.
- Network switch between Wi-Fi and cellular.
- App process killed during upload.
- App relaunched with pending segments.
- Low disk space during recording and during queue backlog.
- Upload succeeds but acknowledgement is lost (idempotent retry).
- Duplicate segment upload attempt.
- Corrupted/incomplete segment and checksum mismatch.
- Long recording with audio/video sync verification.
