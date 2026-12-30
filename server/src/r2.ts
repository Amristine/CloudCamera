import {
  HeadObjectCommand,
  S3Client,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from './config.js';

const r2 = new S3Client({
  region: 'auto',
  endpoint: `https://${config.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: config.R2_ACCESS_KEY_ID,
    secretAccessKey: config.R2_SECRET_ACCESS_KEY,
  },
});

export function createSegmentObjectKey(
  userId: string,
  recordingId: string,
  sequence: number,
) {
  return `users/${userId}/recordings/${recordingId}/segment-${String(sequence).padStart(4, '0')}.mp4`;
}

export async function createSegmentUploadUrl(objectKey: string) {
  const command = new PutObjectCommand({
    Bucket: config.R2_BUCKET_NAME,
    Key: objectKey,
    ContentType: 'video/mp4',
  });

  const uploadUrl = await getSignedUrl(r2, command, { expiresIn: 600 });
  return {
    uploadUrl,
    expiresInSeconds: 600,
    requiredHeaders: { 'Content-Type': 'video/mp4' },
  };
}

export async function verifyUploadedSegment(objectKey: string, expectedSize: number) {
  const result = await r2.send(new HeadObjectCommand({
    Bucket: config.R2_BUCKET_NAME,
    Key: objectKey,
  }));

  if (result.ContentLength !== expectedSize) {
    throw new Error('Uploaded object size does not match the expected segment size.');
  }

  if (result.ContentType && result.ContentType !== 'video/mp4') {
    throw new Error('Uploaded object has an unexpected content type.');
  }

  return {
    sizeBytes: result.ContentLength ?? 0,
    contentType: result.ContentType ?? 'video/mp4',
    etag: result.ETag ?? null,
  };
}
