export type LocalRecording = {
  id: string;
  createdAt: number;
  durationSeconds: number;
  sizeBytes: number;
  mimeType: string;
  driveFileId?: string;
  driveUploadedAt?: number;
  blob: Blob;
};

const DATABASE_NAME = 'cloudora-web';
const STORE_NAME = 'recordings';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local recording storage.'));
  });
}

export async function saveRecording(recording: LocalRecording): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put(recording);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not save recording.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Recording save was cancelled.'));
  });
  database.close();
}

export async function listRecordings(): Promise<Omit<LocalRecording, 'blob'>[]> {
  const database = await openDatabase();
  try {
    // Iterate one record at a time instead of getAll(), which clones every
    // video Blob into memory just to build the library metadata list.
    const records = await new Promise<Omit<LocalRecording, 'blob'>[]>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).openCursor();
      const metadata: Omit<LocalRecording, 'blob'>[] = [];
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          resolve(metadata);
          return;
        }
        const { blob: _blob, ...item } = cursor.value as LocalRecording;
        metadata.push(item);
        cursor.continue();
      };
      request.onerror = () => reject(request.error ?? new Error('Could not read recordings.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Could not read recordings.'));
    });
    return records.sort((a, b) => b.createdAt - a.createdAt);
  } finally {
    database.close();
  }
}

export async function getRecording(id: string): Promise<LocalRecording | undefined> {
  const database = await openDatabase();
  const record = await new Promise<LocalRecording | undefined>((resolve, reject) => {
    const request = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(id);
    request.onsuccess = () => resolve(request.result as LocalRecording | undefined);
    request.onerror = () => reject(request.error ?? new Error('Could not open recording.'));
  });
  database.close();
  return record;
}

export async function deleteRecording(id: string): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not delete recording.'));
  });
  database.close();
}


export async function markRecordingUploaded(id: string, driveFileId: string): Promise<void> {
  const recording = await getRecording(id);
  if (!recording) throw new Error('Recording not found in local storage.');
  await saveRecording({
    ...recording,
    driveFileId,
    driveUploadedAt: Date.now(),
  });
}
