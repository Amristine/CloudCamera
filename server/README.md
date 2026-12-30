# Cloudora Upload API

Small Node.js API that issues short-lived Cloudflare R2 upload URLs and verifies completed uploads.

## Security model

- The mobile app sends its Supabase access token as a bearer token.
- The API verifies the token with Supabase Auth before authorizing any object operation.
- Object keys are generated server-side and scoped to the authenticated user's ID.
- R2 credentials never leave this server.
- Upload URLs permit a single PUT to a single object and expire after 10 minutes.
- The completion endpoint checks the stored object's size and content type before returning verified status.

## Setup

1. Create a private R2 bucket in the Cloudflare dashboard.
2. Create an R2 API token with Object Read & Write permission scoped only to that bucket.
3. Copy the Access Key ID and Secret Access Key, and note the Cloudflare Account ID.
4. Copy .env.example to .env and fill in the values. Never commit .env.
5. Use the Supabase project URL and anon/publishable key from the same project used by the mobile app.

```bash
npm install
npm run dev
```

Production:

```bash
npm run build
npm start
```

## Endpoints

### GET /health

Unauthenticated liveness endpoint.

### POST /v1/uploads/sign

Requires Authorization: Bearer <Supabase access token>.

Request JSON fields:
- recordingId: current Cloudora recording ID
- sequence: positive segment sequence number
- sizeBytes: local segment byte size

Response contains an object key, a 10-minute presigned PUT URL, and the required Content-Type: video/mp4 header.

### POST /v1/uploads/complete

Requires the same bearer token and request fields. The API performs an R2 HEAD request and only returns verified: true when the stored object size matches.

## Important

This API currently verifies the R2 object itself but does not persist recording metadata in PostgreSQL yet. The mobile app must not delete local files unless this endpoint returns verified: true and the local manifest has been updated to verified.

For production, add request rate limits, upload quotas, monitoring, and a database record/unique constraint for each user + recording + segment. Large segments should move to multipart uploads rather than a single PUT.
