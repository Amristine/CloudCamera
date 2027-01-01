type GoogleTokenResponse = { access_token?: string; expires_in?: number; error?: string };
type GoogleTokenClient = { requestAccessToken: (options?: { prompt?: string }) => void };
declare global {
  interface Window {
    google?: { accounts: { oauth2: { initTokenClient: (config: {
      client_id: string; scope: string; callback: (response: GoogleTokenResponse) => void;
      error_callback?: (error: { type?: string; message?: string }) => void;
    }) => GoogleTokenClient } } };
  }
}

let accessToken = '';
let tokenExpiresAt = 0;
let tokenClient: GoogleTokenClient | null = null;
let tokenPromise: Promise<string> | null = null;
let resolveToken: ((token: string) => void) | null = null;
let rejectToken: ((error: Error) => void) | null = null;

function clientId() { return import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined; }

async function loadGoogleIdentity() {
  if (window.google?.accounts?.oauth2) return;
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Could not load Google sign-in. Check your connection.'));
    document.head.appendChild(script);
  });
  if (!window.google?.accounts?.oauth2) throw new Error('Google sign-in did not initialize.');
}

async function ensureTokenClient() {
  if (tokenClient) return;
  const id = clientId();
  if (!id) throw new Error('Google Drive is not configured. Add VITE_GOOGLE_CLIENT_ID to the web app environment.');
  await loadGoogleIdentity();
  tokenClient = window.google!.accounts.oauth2.initTokenClient({
    client_id: id,
    scope: 'https://www.googleapis.com/auth/drive.file',
    callback: (response) => {
      if (response.error || !response.access_token) {
        rejectToken?.(new Error('Google Drive authorization was not completed.'));
        return;
      }
      accessToken = response.access_token;
      tokenExpiresAt = Date.now() + (response.expires_in ?? 3600) * 1000;
      resolveToken?.(accessToken);
    },
    error_callback: (error) => {
      const reason = error?.type === 'popup_failed_to_open'
        ? 'The Google sign-in popup was blocked. Allow popups for cloudcamera.vercel.app and try again.'
        : error?.type === 'popup_closed'
          ? 'The Google sign-in window was closed before authorization finished.'
          : `Google sign-in could not start (${error?.type ?? 'unknown error'}). Check the OAuth client ID and authorized website origin.`;
      rejectToken?.(new Error(reason));
    },
  });
}

export async function connectGoogleDrive() {
  await ensureTokenClient();
  await getAccessToken(true);
}

export function isGoogleDriveConnected() {
  return Boolean(accessToken && Date.now() < tokenExpiresAt - 30_000);
}

async function getAccessToken(forcePrompt = false): Promise<string> {
  if (!forcePrompt && isGoogleDriveConnected()) return accessToken;
  await ensureTokenClient();
  if (tokenPromise) return tokenPromise;
  tokenPromise = new Promise<string>((resolve, reject) => {
    resolveToken = resolve;
    rejectToken = reject;
    tokenClient!.requestAccessToken({ prompt: forcePrompt ? 'consent' : '' });
  }).finally(() => {
    tokenPromise = null;
    resolveToken = null;
    rejectToken = null;
  });
  return tokenPromise;
}

async function driveRequest(url: string, init: RequestInit, token: string) {
  const response = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`Google Drive request failed (${response.status}). Please reconnect and retry.`);
  return response;
}

async function getCloudoraFolder(token: string) {
  const query = encodeURIComponent("name = 'Cloudora' and mimeType = 'application/vnd.google-apps.folder' and trashed = false");
  const search = await driveRequest(`https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id)&pageSize=10`, {}, token);
  const result = await search.json() as { files?: Array<{ id: string }> };
  if (result.files?.[0]?.id) return result.files[0].id;
  const created = await driveRequest('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Cloudora', mimeType: 'application/vnd.google-apps.folder' }),
  }, token);
  return (await created.json() as { id: string }).id;
}

export async function uploadRecordingToDrive(
  recording: { id: string; createdAt: number; mimeType: string; blob: Blob },
  onProgress?: (percent: number) => void,
) {
  const token = await getAccessToken();
  const folderId = await getCloudoraFolder(token);
  const extension = recording.mimeType.includes('mp4') ? 'mp4' : 'webm';
  const fileName = `CloudCamera-${new Date(recording.createdAt).toISOString().replace(/[:.]/g, '-')}-${recording.id}.${extension}`;
  const duplicateQuery = encodeURIComponent(`name = '${fileName}' and '${folderId}' in parents and trashed = false`);
  const duplicateResponse = await driveRequest(`https://www.googleapis.com/drive/v3/files?q=${duplicateQuery}&fields=files(id,webViewLink)&pageSize=1`, {}, token);
  const duplicateResult = await duplicateResponse.json() as { files?: Array<{ id: string; webViewLink?: string }> };
  if (duplicateResult.files?.[0]) {
    const existing = duplicateResult.files[0];
    return existing.webViewLink ?? `https://drive.google.com/file/d/${existing.id}/view`;
  }
  const metadata = {
    name: fileName,
    mimeType: recording.mimeType || 'application/octet-stream',
    parents: [folderId],
  };
  const boundary = 'cloudcamera_upload_boundary';
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
    JSON.stringify(metadata),
    `\r\n--${boundary}\r\nContent-Type: ${recording.mimeType || 'application/octet-stream'}\r\n\r\n`,
    recording.blob,
    `\r\n--${boundary}--`,
  ]);
  return await new Promise<string>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink');
    request.setRequestHeader('Authorization', `Bearer ${token}`);
    request.setRequestHeader('Content-Type', `multipart/related; boundary=${boundary}`);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
    };
    request.onerror = () => reject(new Error('Network error while uploading to Google Drive. Retry when your connection is stable.'));
    request.onabort = () => reject(new Error('Google Drive upload was cancelled.'));
    request.onload = () => {
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(`Google Drive upload failed (${request.status}). Reconnect Drive and retry.`));
        return;
      }
      try {
        const file = JSON.parse(request.responseText) as { id: string; webViewLink?: string };
        resolve(file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view`);
      } catch {
        reject(new Error('Google Drive returned an invalid upload response.'));
      }
    };
    request.send(body);
  });
}
