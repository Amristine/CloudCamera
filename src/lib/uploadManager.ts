import RNFS from 'react-native-fs';
import {
  deleteVerifiedSegment,
  listPendingSegments,
  updateSegmentStatus,
  type PendingSegment,
} from './segmentStore';
import { supabase } from './supabase';

type SignedUpload = {
  objectKey: string;
  uploadUrl: string;
  expiresInSeconds: number;
  requiredHeaders: Record<string, string>;
};

type UploadComplete = {
  verified: boolean;
  objectKey: string;
  sizeBytes: number;
};

export type UploadProgress = {
  completed: number;
  total: number;
  currentFile: string | null;
};

const apiBaseUrl = process.env.EXPO_PUBLIC_CLOUDORA_API_URL?.replace(/\/$/, '');
export const isUploadConfigured = Boolean(apiBaseUrl && supabase);

async function getAccessToken() {
  if (!supabase) {
    throw new Error('Supabase is not configured. Add the public Supabase values to .env.');
  }

  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session?.access_token) {
    throw new Error('Sign in to Cloudora before uploading recordings.');
  }

  return data.session.access_token;
}

async function postJson<T>(
  path: string,
  token: string,
  body: Record<string, unknown>,
): Promise<T> {
  if (!apiBaseUrl) {
    throw new Error('Cloudora upload API URL is missing from .env.');
  }

  const response = await fetch(`${apiBaseUrl}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      typeof payload.error === 'string' ? payload.error : `Upload API failed (${response.status}).`,
    );
  }

  return payload as T;
}

async function uploadOneSegment(segment: PendingSegment, token: string) {
  const attempts = (segment.attempts ?? 0) + 1;

  await updateSegmentStatus(segment.manifestPath, segment.sequence, 'uploading', {
    attempts,
    lastError: '',
  });

  try {
    const requestBody = {
      recordingId: segment.recordingId,
      sequence: segment.sequence,
      sizeBytes: segment.sizeBytes,
    };

    const signed = await postJson<SignedUpload>('/v1/uploads/sign', token, requestBody);

    const upload = RNFS.uploadFiles({
      toUrl: signed.uploadUrl,
      files: [{
        name: 'file',
        filename: segment.fileName,
        filepath: segment.filePath,
        filetype: 'video/mp4',
      }],
      method: 'PUT',
      headers: signed.requiredHeaders,
      binaryStreamOnly: true,
    });

    const result = await upload.promise;
    if (result.statusCode < 200 || result.statusCode >= 300) {
      throw new Error(`R2 upload failed with HTTP ${result.statusCode}.`);
    }

    const completed = await postJson<UploadComplete>(
      '/v1/uploads/complete',
      token,
      requestBody,
    );

    if (!completed.verified || completed.sizeBytes !== segment.sizeBytes) {
      throw new Error('Cloud verification did not match the local segment.');
    }

    await updateSegmentStatus(
      segment.manifestPath,
      segment.sequence,
      'verified',
      { attempts, lastError: '' },
    );

    // Local data is deleted only after the server verifies the R2 object
    // and the durable manifest has been updated to "verified".
    await deleteVerifiedSegment(segment.manifestPath, segment.sequence);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown upload error.';
    await updateSegmentStatus(
      segment.manifestPath,
      segment.sequence,
      'failed',
      { attempts, lastError: message },
    );
    throw error;
  }
}

async function runPendingUploads(
  onProgress?: (progress: UploadProgress) => void,
) {
  const token = await getAccessToken();
  const pending = await listPendingSegments();

  let completed = 0;
  onProgress?.({
    completed,
    total: pending.length,
    currentFile: pending[0]?.fileName ?? null,
  });

  for (const segment of pending) {
    try {
      await uploadOneSegment(segment, token);
    } catch (error) {
      // Keep going so one bad segment does not block later queued files.
      console.warn('Cloudora segment upload failed:', segment.fileName, error);
    }

    completed += 1;
    onProgress?.({
      completed,
      total: pending.length,
      currentFile: pending[completed]?.fileName ?? null,
    });
  }

  const remaining = await listPendingSegments();
  return {
    attempted: pending.length,
    remaining: remaining.length,
  };
}


let activeUpload: Promise<{ attempted: number; remaining: number }> | null = null;

export function uploadPendingSegments(
  onProgress?: (progress: UploadProgress) => void,
) {
  if (activeUpload) return activeUpload;

  activeUpload = runPendingUploads(onProgress).finally(() => {
    activeUpload = null;
  });

  return activeUpload;
}
