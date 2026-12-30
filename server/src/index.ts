import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { z } from 'zod';
import { requireUser, type AuthenticatedRequest } from './auth.js';
import { config } from './config.js';
import {
  createSegmentObjectKey,
  createSegmentUploadUrl,
  verifyUploadedSegment,
} from './r2.js';

const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.use(cors({
  origin: config.CORS_ORIGINS
    ? config.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)
    : false,
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Authorization', 'Content-Type'],
}));
app.use(express.json({ limit: '16kb' }));

const segmentSchema = z.object({
  recordingId: z.string().regex(/^recording-[0-9]+-[a-z0-9]+$/),
  sequence: z.number().int().min(1).max(999999),
  sizeBytes: z.number().int().positive().max(100 * 1024 * 1024),
});

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'cloudora-upload-api' });
});

app.post('/v1/uploads/sign', requireUser, async (req: AuthenticatedRequest, res) => {
  const parsed = segmentSchema.safeParse(req.body);
  if (!parsed.success || !req.userId) {
    res.status(400).json({ error: 'Invalid segment upload request.' });
    return;
  }

  try {
    const { recordingId, sequence } = parsed.data;
    const objectKey = createSegmentObjectKey(req.userId, recordingId, sequence);
    const signed = await createSegmentUploadUrl(objectKey);

    res.json({
      objectKey,
      uploadUrl: signed.uploadUrl,
      expiresInSeconds: signed.expiresInSeconds,
      requiredHeaders: signed.requiredHeaders,
    });
  } catch (error) {
    console.error('Could not sign segment upload:', error);
    res.status(500).json({ error: 'Could not create upload authorization.' });
  }
});

app.post('/v1/uploads/complete', requireUser, async (req: AuthenticatedRequest, res) => {
  const parsed = segmentSchema.safeParse(req.body);
  if (!parsed.success || !req.userId) {
    res.status(400).json({ error: 'Invalid upload completion request.' });
    return;
  }

  try {
    const { recordingId, sequence, sizeBytes } = parsed.data;
    const objectKey = createSegmentObjectKey(req.userId, recordingId, sequence);
    const verified = await verifyUploadedSegment(objectKey, sizeBytes);

    res.json({
      verified: true,
      objectKey,
      ...verified,
    });
  } catch (error) {
    console.error('Could not verify uploaded segment:', error);
    res.status(409).json({
      error: error instanceof Error ? error.message : 'Could not verify uploaded segment.',
    });
  }
});

app.listen(config.PORT, () => {
  console.log(`Cloudora upload API listening on port ${config.PORT}`);
});
