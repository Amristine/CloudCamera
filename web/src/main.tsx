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
    return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Cloudora home">
          <span className="brand-mark"><span /></span>
          <span className="brand-name">cloudora</span>
        </a>
        <div className="topbar-center"><span className="workspace-dot" /> PERSONAL WORKSPACE</div>
        <div className="topbar-right">
          <span className={driveConnected ? "connection-state is-connected" : "connection-state"}>
            <span className="state-dot" />{driveConnected ? "Drive connected" : "Local storage"}
          </span>
          <span className="avatar">R</span>
        </div>
      </header>

      <div className="page-content">
        <section className="page-heading">
          <div>
            <div className="section-kicker">YOUR CREATIVE SPACE <span> / </span> CAMERA</div>
            <h1>Make the moment <em>yours.</em></h1>
            <p>Capture directly from your browser. Your recordings are saved on this device, with Google Drive when you need it.</p>
          </div>
          <div className="heading-meta"><span className="live-indicator" /> PRIVATE SESSION <span className="meta-divider" /> AUTO-SAVE ON</div>
        </section>

        <div className="studio-grid">
          <section className="camera-panel" aria-label="Camera recorder">
            <div className="panel-topline">
              <div className="panel-label"><span className="tiny-camera-icon">◉</span> CAMERA STUDIO</div>
              <div className={isRecording ? "capture-state recording-state" : "capture-state"}><span />{isRecording ? "RECORDING" : "STANDBY"}</div>
            </div>
            <div className="preview-frame">
              <video ref={videoRef} autoPlay muted playsInline />
              {!isRecording && !streamRef.current && (
                <div className="preview-placeholder">
                  <div className="lens-mark"><span /></div>
                  <strong>Your frame starts here.</strong>
                  <span>Turn on your camera when you’re ready.</span>
                </div>
              )}
              <div className="preview-corner top-left" />
              <div className="preview-corner top-right" />
              <div className="preview-corner bottom-left" />
              <div className="preview-corner bottom-right" />
              {isRecording && <div className="recording-timer"><span />{formatTime(elapsed)}</div>}
              <div className="preview-format">HD <span>·</span> 16:9</div>
            </div>
            <div className="control-bar">
              <button className="camera-switch" onClick={switchCamera} disabled={isRecording || isStarting} aria-label="Switch camera">
                <span className="switch-icon">↻</span><span>Flip camera</span>
              </button>
              <div className="record-control-wrap">
                <button className={isRecording ? "record-button is-recording" : "record-button"} onClick={isRecording ? stopRecording : startRecording} disabled={isStarting}>
                  <span className="record-button-icon" />{isStarting ? "Starting camera…" : isRecording ? "Stop recording" : "Start recording"}
                </button>
              </div>
              <div className="capture-duration">{isRecording ? formatTime(elapsed) : "READY TO CAPTURE"}</div>
            </div>
            <div className="camera-feedback">
              <span className="feedback-mark">i</span>
              <span>{message}</span>
            </div>
            {error && <p className="error-line" role="alert">{error}</p>}
          </section>

          <aside className="side-column">
            <section className="side-card storage-panel">
              <div className="side-card-heading"><span className="side-icon">↗</span><span>YOUR STORAGE</span><span className="panel-index">01</span></div>
              <h2>Keep it close.<br /><em>Back it up.</em></h2>
              <p>Your videos are saved to this browser first. Connect Drive to keep a cloud copy of every new segment.</p>
              <div className="drive-account">
                <div className="drive-logo"><span className="drive-triangle">▲</span></div>
                <div className="drive-account-copy"><strong>Google Drive</strong><span>{driveConnected ? "Connected to your account" : "Cloud backup destination"}</span></div>
                <span className={driveConnected ? "drive-status active" : "drive-status"} />
              </div>
              <button className="drive-action" onClick={() => void handleConnectDrive()} disabled={driveBusy}>
                {driveBusy ? "Connecting…" : driveConnected ? "Reconnect Google Drive" : "Connect Google Drive"} <span>↗</span>
              </button>
              <div className="storage-assurance"><span>✓</span> Your local recordings stay on this device.</div>
            </section>

            <section className="side-card privacy-panel">
              <div className="side-card-heading"><span className="side-icon">✳</span><span>MADE TO BE PRIVATE</span><span className="panel-index">02</span></div>
              <h3>Your camera.<br />Your control.</h3>
              <p>Camera and microphone access begins only when you press record. Nothing is streamed to Cloudora.</p>
              <a href="/privacy">Explore our privacy approach <span>↗</span></a>
            </section>
          </aside>
        </div>

        <section className="library-section">
          <div className="library-header">
            <div><div className="section-kicker">THE GOOD STUFF <span> / </span> YOUR DEVICE</div><h2>Your recordings <span className="recording-count">{recordings.length.toString().padStart(2, "0")}</span></h2></div>
            <div className="library-caption"><span className="library-dot" /> STORED LOCALLY</div>
          </div>
          {isLoading ? <p className="empty-state">Loading your recordings…</p> : recordings.length === 0 ? (
            <div className="empty-state"><span className="empty-symbol">▤</span><div><strong>Your library is waiting.</strong><span>Your captured moments will appear here after you stop recording.</span></div></div>
          ) : (
            <div className="recording-list">
              {recordings.map((recording, index) => (
                <article className="recording-row" key={recording.id}>
                  <div className="recording-index">{String(index + 1).padStart(2, "0")}</div>
                  <div className="recording-art"><span>▶</span></div>
                  <div className="recording-info">
                    <strong>Cloudora capture {String(index + 1).padStart(2, "0")}</strong>
                    <span>{new Date(recording.createdAt).toLocaleString()} <i>·</i> {formatTime(recording.durationSeconds)} <i>·</i> {formatSize(recording.sizeBytes)}</span>
                  </div>
                  <span className={recording.driveFileId ? "upload-tag uploaded" : "upload-tag"}>{recording.driveFileId ? "IN DRIVE" : "ON DEVICE"}</span>
                  <div className="recording-actions">
                    <button className="text-button" onClick={() => void downloadRecording(recording.id)}>Download</button>
                    <button className="text-button" disabled={uploadingIds.includes(recording.id) || Boolean(recording.driveFileId)} onClick={() => void uploadToDrive(recording.id)}>{uploadingIds.includes(recording.id) ? "Uploading…" : recording.driveFileId ? "Uploaded" : "Upload to Drive"}</button>
                    <button className="text-button danger" onClick={() => void removeRecording(recording.id)}>Delete</button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
      <footer className="app-footer"><span>© CLOUDORA</span><span>CAPTURE WITH INTENTION.</span><nav><a href="/privacy">Privacy</a><a href="/terms">Terms</a></nav></footer>
    </main>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
);
