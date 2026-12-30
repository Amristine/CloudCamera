import RNFS from 'react-native-fs';

export type StoredSegment = {
  sequence: number;
  filePath: string;
  fileName: string;
  sizeBytes: number;
  createdAt: string;
  status: 'pending_upload';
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

export async function createRecordingSession(): Promise<{
  session: RecordingSession;
  manifest: RecordingManifest;
}> {
  const suffix = Math.random().toString(36).slice(2, 8);
  const id = `recording-${Date.now()}-${suffix}`;
  const directory = `${RNFS.DocumentDirectoryPath}/cloudora/${id}`;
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
  };

  const rawManifest = await RNFS.readFile(session.manifestPath, 'utf8');
  const manifest = JSON.parse(rawManifest) as RecordingManifest;

  const alreadySaved = manifest.segments.some(
    (item) => item.sequence === sequence,
  );

  if (!alreadySaved) {
    manifest.segments.push(segment);
    manifest.segments.sort((a, b) => a.sequence - b.sequence);
  }

  manifest.updatedAt = new Date().toISOString();
  await writeManifest(session.manifestPath, manifest);

  return segment;
}

export async function finishRecordingSession(
  session: RecordingSession,
  status: 'completed' | 'failed',
): Promise<void> {
  const rawManifest = await RNFS.readFile(session.manifestPath, 'utf8');
  const manifest = JSON.parse(rawManifest) as RecordingManifest;
  manifest.status = status;
  manifest.updatedAt = new Date().toISOString();
  await writeManifest(session.manifestPath, manifest);
}
