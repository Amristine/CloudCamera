type GoogleTokenResponse = { access_token?: string; expires_in?: number; error?: string };
type GoogleTokenClient = { requestAccessToken: (options?: { prompt?: string }) => void };
declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (response: GoogleTokenResponse) => void;
            error_callback?: (error: unknown) => void;
          }) => GoogleTokenClient;
        };
      };
    };
  }
}

let accessToken = '';
let tokenExpiresAt = 0;
let tokenClient: GoogleTokenClient | null = null;
let tokenPromise: Promise<string> | null = null;

function clientId() {
  return import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
}

function loadGoogleIdentity(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-google-identity]');
    const script = existing ?? document.createElement('script');
    if (!existing) {
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.googleIdentity = 'true';
      document.head.appendChild(script);
    }
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener('error', () => reject(new Error('Could not load Google sign-in. Check your connection and try again.')), { once: true });
    if (window.google?.accounts?.oauth2) resolve();
  });
}

export async function connectGoogleDrive(): Promise<void> {
  const id = clientId();
  if (!id) throw new Error('Google Drive is not configured yet. Add VITE_GOOGLE_CLIENT_ID to the web app environment.');
  await loadGoogleIdentity();
  if (!window.google?.accounts?.oauth2) throw new Error('Google sign-in did not initialize. Please try again.');
  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: id,
    scope: 'https://www.googleapis.com/auth/drive.file',
    callback: () => undefined,
    error_callback: () => undefined,
  });
  await getAccessToken(true);
}

export function isGoogleDriveConnected() {
  return Boolean(accessToken && Date.now() < tokenExpiresAt - 30_000);
}

async function getAccessToken(forcePrompt = false): Promise<string> {
  if (!forcePrompt && isGoogleDriveConnected()) return accessToken;
  if (!tokenClient) {
    const id = clientId();
    if (!id) throw new Error('Add VITE_GOOGLE_CLIENT_ID to the web app environment first.');
    await loadGoogleIdentity();
    if (!window.google?.accounts?.oauth2) throw new Error('Google sign-in did not initialize.');
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: id,
      scope: 'https://www.googleapis.com/auth/drive.file',
      callback: () => undefined,
    });
  }
  if (tokenPromise) return tokenPromise;
  tokenPromise = new Promise<string>((resolve, reject) => {
    tokenClient!.requestAccessToken({ prompt: forcePrompt ? 'consent' : '' });
    const client = tokenClient!;
    // GIS invokes the callback configured at initialization. Recreate it with a one-shot callback.
    void client;
    const id = clientId()!;
    tokenClient = window.google!.accounts.oauth2.initTokenClient({
      client_id: id,
      scope: 'https://www.googleapis.com/auth/drive.file',
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(new Error('Google Drive authorization was not completed.'));
          return;
        }
        accessToken = response.access_token;
        tokenExpiresAt = Date.now() + (response.expires_in ?? 3600) * 1000;
        resolve(accessToken);
      },
      error_callback: () => reject(new Error('Google Drive authorization failed.')),
    });
    tokenClient.requestAccessToken({ prompt: forcePrompt ? 'consent' : '' });
  }).finally(() => { tokenPromise = null; });
  return tokenPromise;
}

async function driveRequest(url: string, init: RequestInit, token: string) {
  const response = await fetch(url, {
    ...init,
    headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Google Drive request failed (${response.status}): ${detail.slice(0, 240)}`);
  }
  return response;
}

async function getCloudoraFolder(token: string): Promise<string> {
  const query = encodeURIComponent("name = 'Cloudora' and mimeType = 'application/vnd.google-apps.folder' and trashed = false");
  const search = await driveRequest(`https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&pageSize=10`, {}, token);
  const result = await search.json() as { files?: Array<{ id: string }> };
  if (result.files?.[0]?.id) return result.files[0].id;
  const created = await driveRequest('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Cloudora', mimeType: 'application/vnd.google-apps.folder' }),
  }, token);
  const folder = await created.json() as { id: string };
  return folder.id;
}

export async function uploadRecordingToDrive(recording: {
  id: string;
  createdAt: number;
  mimeType: string;
  blob: Blob;
}): Promise<string> {
  const token = await getAccessToken();
  const folderId = await getCloudoraFolder(token);
  const extension = recording.mimeType.includes('mp4') ? 'mp4' : 'webm';
  const metadata = {
    name: `Cloudora-${new Date(recording.createdAt).toISOString().replace(/[:.]/g, '-')}-${recording.id}.${extension}`,
    mimeType: recording.mimeType || 'application/octet-stream',
    parents: [folderId],
  };
  const boundary = 'cloudora_upload_boundary';
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
    JSON.stringify(metadata),
    `\r\n--${boundary}\r\nContent-Type: ${recording.mimeType || 'application/octet-stream'}\r\n\r\n`,
    recording.blob,
    `\r\n--${boundary}--`,
  ]);
  const response = await driveRequest('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  }, token);
  const file = await response.json() as { id: string; webViewLink?: string };
  return file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view`;
}
