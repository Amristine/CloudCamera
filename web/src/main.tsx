import { useCallback, useEffect, useRef, useState } from 'react';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { deleteRecording, getRecording, listRecordings, markRecordingUploaded, saveRecording, type LocalRecording } from './lib/recordingStore';
import { connectGoogleDrive, isGoogleDriveConnected, uploadRecordingToDrive } from './lib/googleDrive';
import './style.css';

const SEGMENT_SECONDS = 30;

function formatTime(seconds: number) {
  const mins = Math.floor(seconds / 60).toString().padStart(2, '0');
  const secs = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${mins}:${secs}`;
}

function formatSize(bytes: number) {
  return bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(0)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const continueRef = useRef(false);
  const segmentStartedAtRef = useRef(0);
  const recordingStartedAtRef = useRef(0);
  const sequenceRef = useRef(0);
  const [isRecording, setIsRecording] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [message, setMessage] = useState('Camera is ready when you are.');
  const [error, setError] = useState('');
  const [recordings, setRecordings] = useState<Omit<LocalRecording, 'blob'>[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');
  const [driveConnected, setDriveConnected] = useState(isGoogleDriveConnected());
  const driveConnectedRef = useRef(isGoogleDriveConnected());
  const [driveBusy, setDriveBusy] = useState(false);
  const [uploadingIds, setUploadingIds] = useState<string[]>([]);
  const uploadingIdsRef = useRef(new Set<string>());

  const refreshRecordings = useCallback(async () => {
    try {
      setRecordings(await listRecordings());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load local recordings.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshRecordings();
    return () => {
      continueRef.current = false;
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, [refreshRecordings]);

  useEffect(() => {
    if (!isRecording) return;
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - recordingStartedAtRef.current) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  const startSegment = useCallback(() => {
    const stream = streamRef.current;
    if (!stream || !continueRef.current) return;
    const mimeType = ['video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      .find((type) => MediaRecorder.isTypeSupported(type));
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch {
      setError('This browser cannot start a supported video recorder.');
      continueRef.current = false;
      setIsRecording(false);
      return;
    }

    const chunks: BlobPart[] = [];
    const segmentNumber = sequenceRef.current;
    sequenceRef.current += 1;
    const segmentStartedAt = Date.now();
    segmentStartedAtRef.current = segmentStartedAt;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = () => {
      setError('The browser reported a recording error.');
      continueRef.current = false;
      setIsRecording(false);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
      const durationSeconds = Math.max(1, Math.round((Date.now() - segmentStartedAt) / 1000));
      const id = `web-recording-${segmentStartedAt}-${segmentNumber}`;
      if (blob.size > 0) {
        const savedRecording = {
          id,
          createdAt: segmentStartedAt,
          durationSeconds,
          sizeBytes: blob.size,
          mimeType: blob.type || 'video/webm',
          blob,
        };
        void saveRecording(savedRecording).then(async () => {
          await refreshRecordings();
          // Upload each segment once. The uploaded marker is persisted in IndexedDB.
          if (driveConnectedRef.current && !savedRecording.driveFileId && !uploadingIdsRef.current.has(id)) {
            uploadingIdsRef.current.add(id);
            setUploadingIds((current) => [...current, id]);
            try {
              const driveLink = await uploadRecordingToDrive(savedRecording);
              const driveFileId = driveLink.match(/\/file\/d\/([^/]+)/)?.[1] ?? driveLink;
              await markRecordingUploaded(id, driveFileId);
              setMessage('Segment saved locally and uploaded to Google Drive.');
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : 'Automatic Google Drive upload failed. Reconnect Drive and retry this segment.');
              setMessage('Segment saved locally. Google Drive upload needs attention.');
            } finally {
              uploadingIdsRef.current.delete(id);
              setUploadingIds((current) => current.filter((item) => item !== id));
              await refreshRecordings();
            }
          }
        }).catch((cause) => {
          setError(cause instanceof Error ? cause.message : 'Could not save this segment locally.');
        });
      }
      if (continueRef.current) {
        window.setTimeout(() => startSegment(), 150);
      } else {
        setIsRecording(false);
        setMessage('Recording stopped. Your segments are saved on this device.');
      }
    };
    recorderRef.current = recorder;
    recorder.start();
    window.setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop();
    }, SEGMENT_SECONDS * 1000);
  }, [refreshRecordings]);

  const startRecording = async () => {
    if (isStarting || isRecording) return;
    setIsStarting(true);
    setError('');
    setMessage('Requesting camera and microphone access…');
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        throw new Error('This browser does not support camera recording. Try a recent Chrome, Edge, or Safari browser.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facingMode }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: true,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      sequenceRef.current = 1;
      recordingStartedAtRef.current = Date.now();
      setElapsed(0);
      continueRef.current = true;
      setIsRecording(true);
      setMessage(driveConnectedRef.current ? 'Recording · each completed 30-second segment will upload to Google Drive.' : 'Recording · saving a new local segment every 30 seconds. Connect Drive to enable automatic uploads.');
      startSegment();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not access the camera.');
      setMessage('Camera is not active.');
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    } finally {
      setIsStarting(false);
    }
  };

  const stopRecording = () => {
    continueRef.current = false;
    const recorder = recorderRef.current;
    if (recorder?.state === 'recording') {
      recorder.stop();
      setMessage('Finishing the current segment…');
    } else {
      setIsRecording(false);
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  const downloadRecording = async (id: string) => {
    try {
      const recording = await getRecording(id);
      if (!recording) throw new Error('Recording not found in local storage.');
      const url = URL.createObjectURL(recording.blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `cloudora-${new Date(recording.createdAt).toISOString().replace(/[:.]/g, '-')}${recording.mimeType.includes('mp4') ? '.mp4' : '.webm'}`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not download this recording.');
    }
  };

  const handleConnectDrive = async () => {
    setDriveBusy(true);
    setError('');
    try {
      await connectGoogleDrive();
      driveConnectedRef.current = true;
      setDriveConnected(true);
      setMessage('Google Drive connected. New completed segments will upload automatically.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not connect Google Drive.');
    } finally {
      setDriveBusy(false);
    }
  };

  const uploadToDrive = async (id: string) => {
    if (uploadingIdsRef.current.has(id)) return;
    const existing = await getRecording(id);
    if (existing?.driveFileId) {
      setMessage('This segment is already uploaded to Google Drive.');
      return;
    }
    uploadingIdsRef.current.add(id);
    setUploadingIds((current) => [...current, id]);
    setError('');
    try {
      const recording = await getRecording(id);
      if (!recording) throw new Error('Recording not found on this device.');
      const link = await uploadRecordingToDrive(recording);
      const driveFileId = link.match(/\/file\/d\/([^/]+)/)?.[1] ?? link;
      await markRecordingUploaded(id, driveFileId);
      await refreshRecordings();
      driveConnectedRef.current = true;
      setDriveConnected(true);
      setMessage('Uploaded to your Google Drive.');
      window.open(link, '_blank', 'noopener,noreferrer');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Google Drive upload failed.');
    } finally {
      uploadingIdsRef.current.delete(id);
      setUploadingIds((current) => current.filter((item) => item !== id));
    }
  };

  const removeRecording = async (id: string) => {
    if (!window.confirm('Delete this recording from this device?')) return;
    await deleteRecording(id);
    await refreshRecordings();
  };

  const switchCamera = async () => {
    if (isRecording || isStarting) return;
    const nextFacingMode = facingMode === 'environment' ? 'user' : 'environment';
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: nextFacingMode }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: true,
      });
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = nextStream;
      if (videoRef.current) {
        videoRef.current.srcObject = nextStream;
        await videoRef.current.play();
      }
      setFacingMode(nextFacingMode);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not switch camera.');
    }
  };

  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Cloudora home">
          <span className="brand-mark">C</span><span>Cloudora</span>
        </a>
        <span className="web-label">PWA · WEB APP</span>
      </header>

      <section className="workspace">
        <div className="intro-copy">
          <div className="eyebrow"><span className="pulse" /> YOUR PERSONAL VIDEO SPACE</div>
          <h1>Capture without<br /><span>limits.</span></h1>
          <p className="intro">Record in your browser. Your video segments are saved locally on this device.</p>
        </div>

        <section className="camera-card" aria-label="Camera recorder">
          <div className="preview">
            <video ref={videoRef} autoPlay muted playsInline />
            {!isRecording && !streamRef.current && (
              <div className="preview-placeholder">
                <div className="camera-symbol">◉</div>
                <strong>Camera preview</strong>
                <span>Allow camera and microphone access to begin.</span>
              </div>
            )}
            <div className="preview-badge">{isRecording ? '● LIVE' : 'READY'}</div>
            {isRecording && <div className="timer">{formatTime(elapsed)}</div>}
          </div>
          <div className="camera-actions">
            <button className="secondary-button" onClick={switchCamera} disabled={isRecording || isStarting}>
              Switch camera
            </button>
            <button className={isRecording ? 'record-button recording' : 'record-button'} onClick={isRecording ? stopRecording : startRecording} disabled={isStarting}>
              <span />{isStarting ? 'Starting…' : isRecording ? 'Stop recording' : 'Start recording'}
            </button>
          </div>
          <p className="status-line">{message}</p>
          {error && <p className="error-line" role="alert">{error}</p>}
          <p className="privacy-note">Camera and microphone are requested only when you start recording. Segments stay in this browser until you download or delete them.</p>
        </section>

        <section className="storage-card">
          <div className="storage-copy">
            <div className="eyebrow">CHOOSE WHERE TO KEEP YOUR VIDEOS</div>
            <h2>Storage destinations</h2>
            <p>Recordings stay on this device first. Connect Google Drive once and each new completed segment will upload automatically. You can also upload older segments manually.</p>
          </div>
          <div className="drive-option">
            <div className="drive-icon">G</div>
            <div className="drive-details"><strong>Google Drive</strong><span>{driveConnected ? 'Connected · new segments upload automatically' : 'Optional · connect to enable automatic uploads'}</span></div>
            <button className="secondary-button drive-connect" onClick={() => void handleConnectDrive()} disabled={driveBusy}>{driveBusy ? 'Connecting…' : driveConnected ? 'Reconnect' : 'Connect'}</button>
          </div>
          <p className="storage-footnote">Recordings are always saved locally first. Automatic Drive uploads apply to new segments while your Google connection is active. Older segments can still be uploaded manually.</p>
        </section>

        <section className="library">
          <div className="library-heading">
            <div><div className="eyebrow">ON THIS DEVICE</div><h2>Your recordings</h2></div>
            <span className="count">{recordings.length} SEGMENTS</span>
          </div>
          {isLoading ? <p className="empty">Loading local recordings…</p> : recordings.length === 0 ? (
            <p className="empty">Your saved video segments will appear here.</p>
          ) : (
            <div className="recording-list">
              {recordings.map((recording) => (
                <article className="recording-row" key={recording.id}>
                  <div className="file-icon">▶</div>
                  <div className="recording-info">
                    <strong>{new Date(recording.createdAt).toLocaleString()}</strong>
                    <span>{formatTime(recording.durationSeconds)} · {formatSize(recording.sizeBytes)} · {recording.mimeType.split(';')[0]}</span>
                  </div>
                  <button className="text-button" onClick={() => void downloadRecording(recording.id)}>Download</button>
                  <button className="text-button" disabled={uploadingIds.includes(recording.id) || Boolean(recording.driveFileId)} onClick={() => void uploadToDrive(recording.id)}>{uploadingIds.includes(recording.id) ? 'Uploading…' : recording.driveFileId ? 'Uploaded' : 'Drive'}</button>
                  <button className="text-button danger" onClick={() => void removeRecording(recording.id)}>Delete</button>
                </article>
              ))}
            </div>
          )}
        </section>
      </section>
      <footer>PRIVATE BY DESIGN <span>·</span> CLOUDORA <span>·</span> <a href="/privacy">Privacy</a> <span>·</span> <a href="/terms">Terms</a></footer>
    </main>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
);
