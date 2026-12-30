import RNFS from 'react-native-fs';

export type SegmentUploadStatus =
  | 'pending_upload'
  | 'uploading'
  | 'uploaded'
  | 'verified'
  | 'failed';

export type StoredSegment = {
  sequence: number;
  filePath: string;
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  status: SegmentUploadStatus;
  attempts?: number;
  lastError?: string;
};

export type RecordingManifest = {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: 'recording' | 'completed' | 'failed';
  segments: StoredSegment[];
};

export type RecordingSession = {
  id: string;
  directory: string;
  manifestPath: string;
};

export type PendingSegment = StoredSegment & {
  recordingId: string;
  manifestPath: string;
};

const rootDirectory = `${RNFS.DocumentDirectoryPath}/cloudora`;

const writeManifest = async (
  manifestPath: string,
  manifest: RecordingManifest,
) => {
  const temporaryPath = `${manifestPath}.tmp`;
  await RNFS.writeFile(temporaryPath, JSON.stringify(manifest, null, 2), 'utf8');

  const exists = await RNFS.exists(manifestPath);
  if (exists) {
    await RNFS.unlink(manifestPath);
  }

  await RNFS.moveFile(temporaryPath, manifestPath);
};

async function readManifest(
  manifestPath: string,
): Promise<RecordingManifest | null> {
  try {
    const raw = await RNFS.readFile(manifestPath, 'utf8');
    return JSON.parse(raw) as RecordingManifest;
  } catch {
    return null;
  }
}

export async function createRecordingSession(): Promise<{
  session: RecordingSession;
  manifest: RecordingManifest;
}> {
  const suffix = Math.random().toString(36).slice(2, 8);
  const id = `recording-${Date.now()}-${suffix}`;
  const directory = `${rootDirectory}/${id}`;
  const manifestPath = `${directory}/manifest.json`;

  await RNFS.mkdir(directory);

  const now = new Date().toISOString();
  const manifest: RecordingManifest = {
    id,
    createdAt: now,
    updatedAt: now,
    status: 'recording',
    segments: [],
  };

  await writeManifest(manifestPath, manifest);

  return {
    session: { id, directory, manifestPath },
    manifest,
  };
}

export function getSegmentFilePath(
  session: RecordingSession,
  sequence: number,
): string {
  const fileName = `segment-${String(sequence).padStart(4, '0')}.mp4`;
  return `${session.directory}/${fileName}`;
}

export async function saveCompletedSegment(
  session: RecordingSession,
  sequence: number,
  filePath: string,
): Promise<StoredSegment> {
  const stat = await RNFS.stat(filePath);
  const fileName = filePath.split('/').pop() ?? `segment-${sequence}.mp4`;

  const segment: StoredSegment = {
    sequence,
    filePath,
    fileName,
    sizeBytes: Number(stat.size),
    createdAt: new Date().toISOString(),
    status: 'pending_upload',
    attempts: 0,
  };

  const manifest = await readManifest(session.manifestPath);
  if (!manifest) {
    throw new Error('Recording manifest is missing or unreadable.');
  }

  const existingIndex = manifest.segments.findIndex(
    (item) => item.sequence === sequence,
  );

  if (existingIndex >= 0) {
    manifest.segments[existingIndex] = segment;
  } else {
    manifest.segments.push(segment);
  }

  manifest.segments.sort((a, b) => a.sequence - b.sequence);
  manifest.updatedAt = new Date().toISOString();
  await writeManifest(session.manifestPath, manifest);

  return segment;
}

export async function finishRecordingSession(
  session: RecordingSession,
  status: 'completed' | 'failed',
): Promise<void> {
  const manifest = await readManifest(session.manifestPath);
  if (!manifest) throw new Error('Recording manifest is missing.');

  manifest.status = status;
  manifest.updatedAt = new Date().toISOString();
  await writeManifest(session.manifestPath, manifest);
}

export async function listPendingSegments(): Promise<PendingSegment[]> {
  const rootExists = await RNFS.exists(rootDirectory);
  if (!rootExists) return [];

  const recordingDirectories = await RNFS.readDir(rootDirectory);
  const pending: PendingSegment[] = [];

  for (const directory of recordingDirectories) {
    if (!directory.isDirectory()) continue;

    const manifestPath = `${directory.path}/manifest.json`;
    const manifest = await readManifest(manifestPath);
    if (!manifest) continue;

    for (const segment of manifest.segments) {
      if (
        segment.status === 'pending_upload' ||
        segment.status === 'failed' ||
        segment.status === 'uploading'
      ) {
        const fileExists = await RNFS.exists(segment.filePath);
        if (fileExists) {
          pending.push({
            ...segment,
            recordingId: manifest.id,
            manifestPath,
          });
        }
      }
    }
  }

  return pending.sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) || a.sequence - b.sequence,
  );
}

export async function updateSegmentStatus(
  manifestPath: string,
  sequence: number,
  status: SegmentUploadStatus,
  details?: { attempts?: number; lastError?: string },
): Promise<void> {
  const manifest = await readManifest(manifestPath);
  if (!manifest) throw new Error('Recording manifest is missing.');

  const segment = manifest.segments.find((item) => item.sequence === sequence);
  if (!segment) throw new Error(`Segment ${sequence} was not found.`);

  segment.status = status;
  if (details?.attempts !== undefined) segment.attempts = details.attempts;
  if (details?.lastError !== undefined) segment.lastError = details.lastError;
  manifest.updatedAt = new Date().toISOString();

  await writeManifest(manifestPath, manifest);
}

export async function deleteVerifiedSegment(
  manifestPath: string,
  sequence: number,
): Promise<void> {
  const manifest = await readManifest(manifestPath);
  if (!manifest) throw new Error('Recording manifest is missing.');

  const segment = manifest.segments.find((item) => item.sequence === sequence);
  if (!segment) throw new Error(`Segment ${sequence} was not found.`);
  if (segment.status !== 'verified') {
    throw new Error('Refusing to delete a segment that is not cloud-verified.');
  }

  const exists = await RNFS.exists(segment.filePath);
  if (exists) await RNFS.unlink(segment.filePath);
}
