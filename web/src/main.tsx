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
  const [showConnectGate, setShowConnectGate] = useState(false);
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
          if (driveConnectedRef.current && !uploadingIdsRef.current.has(id)) {
            uploadingIdsRef.current.add(id);
            setUploadingIds((current) => [...current, id]);
            try {
              const driveLink = await uploadRecordingToDrive(savedRecording);
              const driveFileId = driveLink;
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
    if (!driveConnectedRef.current) {
      setShowConnectGate(true);
      return;
    }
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

  const handleGateConnect = async () => {
    await handleConnectDrive();
    if (driveConnectedRef.current) {
      setShowConnectGate(false);
      await startRecording();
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
      const driveFileId = link;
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
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Cloudora home"><span className="brand-mark"><span /></span><span className="brand-name">cloudora</span></a>
        <div className="topbar-center"><span className="workspace-dot" /> PERSONAL WORKSPACE</div>
        <div className="topbar-right"><span className={driveConnected ? "connection-state is-connected" : "connection-state"}><span className="state-dot" />{driveConnected ? "Drive connected" : "Local storage"}</span><span className="avatar">C</span></div>
      </header>
      <div className="page-content">
        <section className="page-heading"><div><div className="section-kicker">YOUR CREATIVE SPACE <span>/</span> CAMERA</div><h1>Make the moment <em>yours.</em></h1><p>Capture directly from your browser. Your recordings are saved on this device, with Google Drive when you need it.</p></div><div className="heading-meta"><span className="live-indicator" /> PRIVATE SESSION <span className="meta-divider" /> AUTO-SAVE ON</div></section>
        <div className="studio-grid">
          <section className="camera-panel" aria-label="Camera recorder">
            <div className="panel-topline"><div className="panel-label"><span className="tiny-camera-icon">◉</span> CAMERA STUDIO</div><div className={isRecording ? "capture-state recording-state" : "capture-state"}><span />{isRecording ? "RECORDING" : "STANDBY"}</div></div>
            <div className="preview-frame"><video ref={videoRef} autoPlay muted playsInline />{!isRecording && !streamRef.current && <div className="preview-placeholder"><div className="lens-mark"><span /></div><strong>Your frame starts here.</strong><span>Turn on your camera when you’re ready.</span></div>}<div className="preview-corner top-left" /><div className="preview-corner top-right" /><div className="preview-corner bottom-left" /><div className="preview-corner bottom-right" />{isRecording && <div className="recording-timer"><span />{formatTime(elapsed)}</div>}<div className="preview-format">HD <span>·</span> 16:9</div></div>
            <div className="control-bar"><button className="camera-switch" onClick={switchCamera} disabled={isRecording || isStarting} aria-label="Switch camera"><span className="switch-icon">↻</span><span>Flip camera</span></button><div className="record-control-wrap"><button className={isRecording ? "record-button is-recording" : "record-button"} onClick={isRecording ? stopRecording : startRecording} disabled={isStarting}><span className="record-button-icon" />{isStarting ? "Starting camera…" : isRecording ? "Stop recording" : "Start recording"}</button></div><div className="capture-duration">{isRecording ? formatTime(elapsed) : "READY TO CAPTURE"}</div></div>
            <div className="camera-feedback"><span className="feedback-mark">i</span><span>{message}</span></div>{error && <p className="error-line" role="alert">{error}</p>}
          </section>
          <aside className="side-column">
            <section className="side-card storage-panel"><div className="side-card-heading"><span className="side-icon">↗</span><span>YOUR STORAGE</span><span className="panel-index">01</span></div><h2>Keep it close.<br /><em>Back it up.</em></h2><p>Your videos are saved to this browser first. Connect Drive to keep a cloud copy of every new segment.</p><div className="drive-account"><div className="drive-logo"><span className="drive-triangle">▲</span></div><div className="drive-account-copy"><strong>Google Drive</strong><span>{driveConnected ? "Connected to your account" : "Cloud backup destination"}</span></div><span className={driveConnected ? "drive-status active" : "drive-status"} /></div><button className="drive-action" onClick={() => void handleConnectDrive()} disabled={driveBusy}>{driveBusy ? "Connecting…" : driveConnected ? "Reconnect Google Drive" : "Connect Google Drive"} <span>↗</span></button><div className="storage-assurance"><span>✓</span> Your local recordings stay on this device.</div></section>
            <section className="side-card privacy-panel"><div className="side-card-heading"><span className="side-icon">✳</span><span>MADE TO BE PRIVATE</span><span className="panel-index">02</span></div><h3>Your camera.<br />Your control.</h3><p>Camera and microphone access begins only when you press record. Nothing is streamed to Cloudora.</p><a href="/privacy">Explore our privacy approach <span>↗</span></a></section>
          </aside>
        </div>
        <section className="library-section"><div className="library-header"><div><div className="section-kicker">THE GOOD STUFF <span>/</span> YOUR DEVICE</div><h2>Your recordings <span className="recording-count">{recordings.length.toString().padStart(2, "0")}</span></h2></div><div className="library-caption"><span className="library-dot" /> STORED LOCALLY</div></div>
          {isLoading ? <p className="empty-state">Loading your recordings…</p> : recordings.length === 0 ? <div className="empty-state"><span className="empty-symbol">▤</span><div><strong>Your library is waiting.</strong><span>Your captured moments will appear here after you stop recording.</span></div></div> : <div className="recording-list">{recordings.map((recording,index)=><article className="recording-row" key={recording.id}><div className="recording-index">{String(index+1).padStart(2,"0")}</div><div className="recording-art"><span>▶</span></div><div className="recording-info"><strong>Cloudora capture {String(index+1).padStart(2,"0")}</strong><span>{new Date(recording.createdAt).toLocaleString()} <i>·</i> {formatTime(recording.durationSeconds)} <i>·</i> {formatSize(recording.sizeBytes)}</span></div><span className={recording.driveFileId ? "upload-tag uploaded" : "upload-tag"}>{recording.driveFileId ? "IN DRIVE" : "ON DEVICE"}</span><div className="recording-actions"><button className="text-button" onClick={() => void downloadRecording(recording.id)}>Download</button><button className="text-button" disabled={uploadingIds.includes(recording.id)||Boolean(recording.driveFileId)} onClick={() => void uploadToDrive(recording.id)}>{uploadingIds.includes(recording.id)?"Uploading…":recording.driveFileId?"Uploaded":"Upload to Drive"}</button><button className="text-button danger" onClick={() => void removeRecording(recording.id)}>Delete</button></div></article>)}</div>}
        </section>
      </div>
      <footer className="app-footer"><span>© CLOUDORA</span><span>CAPTURE WITH INTENTION.</span><nav><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav></footer>
      {showConnectGate && (
        <div className="connect-gate" role="dialog" aria-modal="true" aria-labelledby="connect-gate-title">
          <div className="connect-gate-card">
            <button className="gate-close" onClick={() => setShowConnectGate(false)} aria-label="Close connect screen">×</button>
            <div className="gate-brand"><span className="brand-mark"><span /></span><span className="brand-name">cloudora</span></div>
            <div className="gate-icon">↗</div>
            <div className="section-kicker">ONE QUICK SETUP</div>
            <h2 id="connect-gate-title">Connect your<br /><em>Google Drive.</em></h2>
            <p>Before you start recording, connect Google Drive so Cloudora can automatically back up each video segment to your account.</p>
            <div className="gate-benefit"><span>✓</span> Automatic backup for new recordings</div>
            <div className="gate-benefit"><span>✓</span> Your videos remain saved on this device too</div>
            <button className="gate-connect-button" onClick={() => void handleGateConnect()} disabled={driveBusy}>{driveBusy ? "Connecting…" : "Connect Google Drive"} <span>↗</span></button>
            {error && <p className="error-line" role="alert">{error}</p>}
            <button className="gate-back" onClick={() => setShowConnectGate(false)}>Back to camera</button>
            <small>Cloudora requests access only to files it creates or that you choose to open with it.</small>
          </div>
        </div>
      )}
    </main>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
);
