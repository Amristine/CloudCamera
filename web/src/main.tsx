import { useCallback, useEffect, useRef, useState } from 'react';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { deleteRecording, getRecording, listRecordings, markRecordingUploaded, saveRecording, type LocalRecording } from './lib/recordingStore';
import { connectGoogleDrive, isGoogleDriveConnected, uploadRecordingToDrive } from './lib/googleDrive';
import './style.css';

const SEGMENT_SECONDS = 30;
const DEFAULT_RECORDING_SETTINGS = { resolution: '720p', frameRate: 30, videoBitrate: 4000000, audioBitrate: 96000 };
type RecordingSettings = typeof DEFAULT_RECORDING_SETTINGS;

function RecordingThumbnail({ onOpen }: { onOpen: () => void }) {
  // Keep the library lightweight: do not decode every saved video just to
  // render a thumbnail while the user scrolls through the list.
  return <button className="recording-thumbnail" onClick={onOpen} aria-label="Preview recording">
    <span>▶</span>
    <span className="thumbnail-play">▶</span>
  </button>;
}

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
  const activeFacingModeRef = useRef<'user' | 'environment'>('environment');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const continueRef = useRef(false);
  const segmentStartedAtRef = useRef(0);
  const recordingStartedAtRef = useRef(0);
  const sequenceRef = useRef(0);
  const [isRecording, setIsRecording] = useState(false);
  const [showRecordingSettings, setShowRecordingSettings] = useState(false);
  const [recordingSettings, setRecordingSettings] = useState<RecordingSettings>(DEFAULT_RECORDING_SETTINGS);
  const [isStarting, setIsStarting] = useState(false);
  const [isSwitchingCamera, setIsSwitchingCamera] = useState(false);
  const [hasCameraPreview, setHasCameraPreview] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [message, setMessage] = useState('Camera is ready when you are.');
  const [error, setError] = useState('');
  const [recordings, setRecordings] = useState<Omit<LocalRecording, 'blob'>[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');
  const [driveConnected, setDriveConnected] = useState(isGoogleDriveConnected());
  const driveConnectedRef = useRef(isGoogleDriveConnected());
  const [backupMode, setBackupMode] = useState<'automatic' | 'manual'>(() => localStorage.getItem('cloudcamera-backup-mode') === 'manual' ? 'manual' : 'automatic');
  const [storageWarning, setStorageWarning] = useState('');
  const [screenAwake, setScreenAwake] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const cameraPanelRef = useRef<HTMLElement>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const [failedUploadIds, setFailedUploadIds] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('cloudcamera-failed-uploads') || '[]') as string[]; } catch { return []; }
  });
  const [driveBusy, setDriveBusy] = useState(false);
  const [showConnectGate, setShowConnectGate] = useState(false);
  const [uploadingIds, setUploadingIds] = useState<string[]>([]);
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});
  const [selectedRecording, setSelectedRecording] = useState<LocalRecording | null>(null);
  const [selectedRecordingUrl, setSelectedRecordingUrl] = useState('');
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const uploadingIdsRef = useRef(new Set<string>());

  const resetRecordingSettings = () => setRecordingSettings(DEFAULT_RECORDING_SETTINGS);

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
    localStorage.setItem('cloudcamera-backup-mode', backupMode);
  }, [backupMode]);

  useEffect(() => {
    localStorage.setItem('cloudcamera-failed-uploads', JSON.stringify(failedUploadIds));
  }, [failedUploadIds]);

  useEffect(() => {
    if (!selectedRecording) {
      setSelectedRecordingUrl('');
      return;
    }
    const url = URL.createObjectURL(selectedRecording.blob);
    setSelectedRecordingUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedRecording]);

  useEffect(() => {
    let active = true;
    const checkStorage = async () => {
      if (!navigator.storage?.estimate) return;
      try {
        const estimate = await navigator.storage.estimate();
        if (!active || !estimate.quota || estimate.usage === undefined) return;
        const free = estimate.quota - estimate.usage;
        setStorageWarning(free < 500 * 1024 * 1024 ? 'Device storage is running low. Download or delete recordings to free space.' : '');
      } catch { /* Storage estimates are optional and browser-dependent. */ }
    };
    void checkStorage();
    const timer = window.setInterval(() => void checkStorage(), 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!isRecording) {
      void wakeLockRef.current?.release().catch(() => undefined);
      wakeLockRef.current = null;
      setScreenAwake(false);
      return;
    }
    let active = true;
    const requestLock = async () => {
      if (!('wakeLock' in navigator)) return;
      try {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
        if (active) setScreenAwake(true);
        wakeLockRef.current.addEventListener('release', () => setScreenAwake(false));
      } catch { setScreenAwake(false); }
    };
    void requestLock();
    const onVisibility = () => { if (document.visibilityState === 'visible' && active) void requestLock(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      void wakeLockRef.current?.release().catch(() => undefined);
      wakeLockRef.current = null;
    };
  }, [isRecording]);

  useEffect(() => {
    const stream = streamRef.current;
    if (!isRecording || !stream) return;
    const videoTrack = stream.getVideoTracks()[0];
    const onEnded = () => {
      // A normal user stop also ends the camera track. Only report an
      // interruption while the recorder is meant to keep running.
      if (!continueRef.current) return;
      continueRef.current = false;
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
      setError('Camera was interrupted or permission was revoked. Your completed segments remain saved.');
      setMessage('Recording paused because the camera became unavailable.');
    };
    const onMute = () => setMessage('Camera temporarily interrupted. Waiting for it to resume…');
    const onUnmute = () => setMessage('Camera resumed. Recording continues.');
    videoTrack?.addEventListener('ended', onEnded);
    videoTrack?.addEventListener('mute', onMute);
    videoTrack?.addEventListener('unmute', onUnmute);
    return () => {
      videoTrack?.removeEventListener('ended', onEnded);
      videoTrack?.removeEventListener('mute', onMute);
      videoTrack?.removeEventListener('unmute', onUnmute);
    };
  }, [isRecording]);

  useEffect(() => {
    const onFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => document.removeEventListener('fullscreenchange', onFullscreen);
  }, []);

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
      // Record the camera stream directly. Avoid a per-frame canvas copy on
      // mobile devices, which can create sustained CPU/GPU and memory pressure.
      recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: recordingSettings.videoBitrate, audioBitsPerSecond: recordingSettings.audioBitrate });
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
          if (driveConnectedRef.current && backupMode === 'automatic' && !uploadingIdsRef.current.has(id)) {
            uploadingIdsRef.current.add(id);
            setUploadingIds((current) => [...current, id]);
            try {
              const driveLink = await uploadRecordingToDrive(savedRecording, (percent) => setUploadProgress((current) => ({ ...current, [id]: percent })));
              const driveFileId = driveLink;
              await markRecordingUploaded(id, driveFileId);
              setFailedUploadIds((current) => current.filter((item) => item !== id));
              setMessage('Segment saved locally and uploaded to Google Drive.');
            } catch (cause) {
              setFailedUploadIds((current) => [...new Set([...current, id])]);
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
        // Release camera and microphone only after the recorder has flushed
        // the final segment. This avoids truncating the last dataavailable event.
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (videoRef.current) {
          videoRef.current.pause();
          videoRef.current.srcObject = null;
        }
        setHasCameraPreview(false);
        setIsRecording(false);
        setMessage('Recording stopped. Your segments are saved on this device.');
      }
    };
    recorderRef.current = recorder;
    try {
      recorder.start();
    } catch (cause) {
      continueRef.current = false;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setHasCameraPreview(false);
      setIsRecording(false);
      setError(cause instanceof Error ? cause.message : 'The browser could not start video encoding.');
      return;
    }
    window.setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop();
    }, SEGMENT_SECONDS * 1000);
  }, [refreshRecordings, recordingSettings, backupMode]);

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
        video: { facingMode: { ideal: facingMode }, width: { ideal: recordingSettings.resolution === '1080p' ? 1920 : 1280 }, height: { ideal: recordingSettings.resolution === '1080p' ? 1080 : 720 }, frameRate: { ideal: recordingSettings.frameRate, max: recordingSettings.frameRate } },
        audio: true,
      });
      streamRef.current = stream;
      const startedFacingMode = stream.getVideoTracks()[0]?.getSettings().facingMode;
      activeFacingModeRef.current = startedFacingMode === 'user' || startedFacingMode === 'environment' ? startedFacingMode : facingMode;
      setHasCameraPreview(true);
      const actualFacingMode = stream.getVideoTracks()[0]?.getSettings().facingMode;
      if (actualFacingMode === 'user' || actualFacingMode === 'environment') setFacingMode(actualFacingMode);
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
      setHasCameraPreview(false);
    } finally {
      setIsStarting(false);
    }
  };

  const stopRecording = () => {
    continueRef.current = false;
    const recorder = recorderRef.current;
    if (recorder?.state === 'recording') {
      // Let MediaRecorder flush its final data before releasing the camera.
      recorder.stop();
      setMessage('Finishing the current segment…');
      return;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
    setHasCameraPreview(false);
    setIsRecording(false);
  };

  const downloadRecording = async (id: string) => {
    try {
      const recording = await getRecording(id);
      if (!recording) throw new Error('Recording not found in local storage.');
      const url = URL.createObjectURL(recording.blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `cloudcamera-${new Date(recording.createdAt).toISOString().replace(/[:.]/g, '-')}${recording.mimeType.includes('mp4') ? '.mp4' : '.webm'}`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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

  const syncPendingRecordings = async () => {
    if (!driveConnectedRef.current) { setShowConnectGate(true); return; }
    const pending = recordings.filter((item) => !item.driveFileId);
    for (const item of pending) await uploadToDrive(item.id);
    await refreshRecordings();
  };

  const toggleFullscreen = async () => {
    const target = cameraPanelRef.current;
    if (!target) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (target.requestFullscreen) await target.requestFullscreen();
      else setError('Fullscreen camera mode is not supported by this browser.');
    } catch { setError('Could not enter fullscreen mode.'); }
  };

  const uploadToDrive = async (id: string, openAfterUpload = true) => {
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
      const link = await uploadRecordingToDrive(recording, (percent) => setUploadProgress((current) => ({ ...current, [id]: percent })));
      const driveFileId = link;
      await markRecordingUploaded(id, driveFileId);
      setFailedUploadIds((current) => current.filter((item) => item !== id));
      await refreshRecordings();
      driveConnectedRef.current = true;
      setDriveConnected(true);
      setMessage('Uploaded to your Google Drive.');
      if (openAfterUpload) window.open(link, '_blank', 'noopener,noreferrer');
    } catch (cause) {
      setFailedUploadIds((current) => [...new Set([...current, id])]);
      setError(cause instanceof Error ? cause.message : 'Google Drive upload failed.');
    } finally {
      uploadingIdsRef.current.delete(id);
      setUploadingIds((current) => current.filter((item) => item !== id));
    }
  };

  // Retry the local backup queue whenever the browser comes back online.
  // Uploads remain idempotent because uploadRecordingToDrive checks Drive for
  // the segment's deterministic filename before creating a new file.
  useEffect(() => {
    if (!driveConnected || backupMode !== 'automatic') return;
    let active = true;
    let retrying = false;
    const retryPendingUploads = async () => {
      if (!active || retrying || !navigator.onLine || !driveConnectedRef.current) return;
      retrying = true;
      try {
        const pending = (await listRecordings()).filter((item) => !item.driveFileId);
        for (const item of pending) {
          if (!active || !navigator.onLine) break;
          await uploadToDrive(item.id, false);
        }
      } finally {
        retrying = false;
      }
    };
    const onOnline = () => {
      setMessage('Internet connection restored. Uploading pending recordings to Google Drive…');
      void retryPendingUploads();
    };
    window.addEventListener('online', onOnline);
    const timer = window.setInterval(() => void retryPendingUploads(), 20000);
    if (navigator.onLine) void retryPendingUploads();
    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      window.clearInterval(timer);
    };
  }, [driveConnected, backupMode]);

  const openRecording = async (id: string) => {
    const recording = await getRecording(id);
    if (recording) {
      setSelectedRecording(recording);
      setTrimStart(0);
      setTrimEnd(recording.durationSeconds);
    }
  };

  const downloadTrimmedRecording = async () => {
    if (!selectedRecording) return;
    const video = document.createElement('video') as HTMLVideoElement & { captureStream?: () => MediaStream };
    const sourceUrl = URL.createObjectURL(selectedRecording.blob);
    video.src = sourceUrl;
    video.muted = false;
    video.playsInline = true;
    try {
      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error('Could not open this video for trimming.'));
      });
      if (!video.captureStream || !window.MediaRecorder) throw new Error('Trimming is not supported in this browser. Try the latest Chrome or Edge.');
      const stream = video.captureStream();
      const chunks: BlobPart[] = [];
      const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const clip = new Promise<Blob>((resolve) => {
        recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || 'video/webm' }));
      });
      if (trimStart > 0) {
        await new Promise<void>((resolve) => { video.onseeked = () => resolve(); video.currentTime = trimStart; });
      }
      recorder.start();
      await video.play();
      await new Promise<void>((resolve) => {
        video.ontimeupdate = () => {
          if (video.currentTime >= trimEnd) { video.pause(); if (recorder.state === 'recording') recorder.stop(); resolve(); }
        };
        video.onended = () => { if (recorder.state === 'recording') recorder.stop(); resolve(); };
      });
      const blob = await clip;
      if (!blob.size) throw new Error('The trimmed clip could not be created.');
      const outputUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = outputUrl;
      anchor.download = `cloudcamera-trimmed-${new Date(selectedRecording.createdAt).toISOString().replace(/[:.]/g, '-')}.webm`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(outputUrl), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not trim this recording.');
    } finally {
      URL.revokeObjectURL(sourceUrl);
      video.pause();
      video.src = '';
    }
  };

  const removeRecording = async (id: string) => {
    if (!window.confirm('Delete this recording from this device?')) return;
    await deleteRecording(id);
    await refreshRecordings();
  };

  const switchCamera = async () => {
    if (isStarting || isSwitchingCamera) return;
    const currentStream = streamRef.current;
    const currentTrack = currentStream?.getVideoTracks()[0];
    const currentDeviceId = currentTrack?.getSettings().deviceId;
    const nextFacingMode = facingMode === 'environment' ? 'user' : 'environment';
    setIsSwitchingCamera(true);
    setError('');

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera access is not supported by this browser.');
      }

      // Do not open two camera devices at once on mobile. Acquiring the
      // second camera while the first is recording can exhaust camera/encoder
      // resources and make some phones unresponsive. Stop cleanly, then let
      // the user restart with the selected camera.
      if (isRecording && recorderRef.current?.state === 'recording') {
        continueRef.current = false;
        setFacingMode(nextFacingMode);
        setMessage('Stopping safely before switching cameras. Tap Start recording to continue with the other camera.');
        recorderRef.current.stop();
        setIsSwitchingCamera(false);
        return;
      }

      /* previous simultaneous-camera switching path removed */
      // Android Chrome may reject a second getUserMedia request with
      // "Could not start video source" while the previous camera is active.
      // Detach and release the old stream before opening the other camera.
      if (videoRef.current) {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
      }
      streamRef.current = null;
      currentStream?.getTracks().forEach((track) => track.stop());

      // Give Android's camera service a moment to release the old camera.
      await new Promise((resolve) => window.setTimeout(resolve, 250));

      let nextStream: MediaStream | null = null;
      try {
        nextStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: nextFacingMode }, width: { ideal: recordingSettings.resolution === '1080p' ? 1920 : 1280 }, height: { ideal: recordingSettings.resolution === '1080p' ? 1080 : 720 }, frameRate: { ideal: recordingSettings.frameRate, max: recordingSettings.frameRate } },
          audio: true,
        });
      } catch {
        // Fall back to an explicitly enumerated camera device below.
      }

      const nextTrack = nextStream?.getVideoTracks()[0];
      const nextDeviceId = nextTrack?.getSettings().deviceId;
      if (!nextStream || (currentDeviceId && nextDeviceId === currentDeviceId)) {
        nextStream?.getTracks().forEach((track) => track.stop());
        const cameras = (await navigator.mediaDevices.enumerateDevices())
          .filter((device) => device.kind === 'videoinput');
        const alternative = cameras.find((device) => device.deviceId !== currentDeviceId);
        if (!alternative) {
          throw new Error(cameras.length < 2
            ? 'Only one camera is available to this browser.'
            : 'Could not identify the other camera. Check camera permissions and try again.');
        }
        nextStream = await navigator.mediaDevices.getUserMedia({
          video: { deviceId: { exact: alternative.deviceId }, width: { ideal: recordingSettings.resolution === '1080p' ? 1920 : 1280 }, height: { ideal: recordingSettings.resolution === '1080p' ? 1080 : 720 }, frameRate: { ideal: recordingSettings.frameRate, max: recordingSettings.frameRate } },
          audio: true,
        });
      }

      streamRef.current = nextStream;
      const actualFacingMode = nextStream.getVideoTracks()[0]?.getSettings().facingMode;
      setFacingMode(actualFacingMode === 'user' || actualFacingMode === 'environment'
        ? actualFacingMode
        : nextFacingMode);
      setHasCameraPreview(true);
      if (videoRef.current) {
        videoRef.current.srcObject = nextStream;
        await videoRef.current.play();
      }
      setMessage('Camera switched.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not switch camera.');
      // If the old stream was released and the new one failed, try to restore
      // the previous facing direction so the preview is not left blank.
      if (!streamRef.current) {
        try {
          const restored = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: facingMode }, width: { ideal: 1920 }, height: { ideal: 1080 } },
            audio: true,
          });
          streamRef.current = restored;
          setHasCameraPreview(true);
          if (videoRef.current) {
            videoRef.current.srcObject = restored;
            await videoRef.current.play();
          }
        } catch {
          setHasCameraPreview(false);
        }
      }
    } finally {
      setIsSwitchingCamera(false);
    }
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="CloudCamera home">
          <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M8 21.5h15.2a5.2 5.2 0 0 0 .2-10.4A7.8 7.8 0 0 0 8.7 13 4.4 4.4 0 0 0 8 21.5Z" /><path d="m12 17 3 3 6-7" /></svg></span>
          <span className="brand-copy"><span className="brand-name">cloudcamera</span><span className="brand-tagline">For moments that mattered more.</span></span>
        </a>
        <div className="topbar-right"><span className={driveConnected ? "connection-state is-connected" : "connection-state"}><span className="state-dot" />{driveConnected ? "Drive connected" : "Drive not connected"}</span></div>
      </header>
      <div className="page-content">
        <section className="page-heading">
          <div><h1>Camera</h1><p>Record a video and save it to your library.</p></div>
        </section>
        <section className="camera-panel" aria-label="Camera recorder" ref={cameraPanelRef}>
          <div className="preview-frame">
            <video ref={videoRef} autoPlay muted playsInline />
            {!hasCameraPreview && <div className="preview-placeholder"><div className="lens-mark"><span /></div><strong>Camera preview</strong><span>Your camera will appear here.</span></div>}
            {isRecording && <div className="recording-timer"><span />{formatTime(elapsed)}</div>}
          </div>
          <div className="mobile-camera-tools">
            <button className="camera-tool" onClick={() => void toggleFullscreen()}>{isFullscreen ? 'Exit full screen' : 'Full-screen camera'}</button>
            {isRecording && <span className="wake-status">{screenAwake ? 'Screen staying awake' : 'Keep-awake unavailable'}</span>}
          </div>
          <div className="control-bar">
            <button className="camera-switch" onClick={switchCamera} disabled={isStarting || isSwitchingCamera}><svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4" /></svg> {isSwitchingCamera ? "Switching…" : facingMode === "environment" ? "Use front camera" : "Use back camera"}</button>
            <div className="record-actions"><button className={isRecording ? "record-button is-recording" : "record-button"} onClick={isRecording ? stopRecording : startRecording} disabled={isStarting}><span className="record-button-icon" />{isStarting ? "Starting…" : isRecording ? "Stop recording" : "Start recording"}</button><div className="settings-wrap"><button className="settings-button" type="button" aria-expanded={showRecordingSettings} aria-controls="recording-settings" onClick={() => setShowRecordingSettings((open) => !open)} disabled={isRecording || isStarting}><svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 4v6M6 14v6" /></svg>Settings</button>{showRecordingSettings && <div className="settings-popover" id="recording-settings"><div className="settings-heading"><strong>Recording settings</strong><button type="button" className="settings-reset" onClick={resetRecordingSettings}>Reset</button></div><label>Resolution<select value={recordingSettings.resolution} onChange={(event) => setRecordingSettings((current) => ({ ...current, resolution: event.target.value as RecordingSettings["resolution"] }))}><option value="720p">720p · HD</option><option value="1080p">1080p · Full HD</option></select></label><label>Frame rate<select value={recordingSettings.frameRate} onChange={(event) => setRecordingSettings((current) => ({ ...current, frameRate: Number(event.target.value) }))}><option value={24}>24 FPS</option><option value={30}>30 FPS</option><option value={60}>60 FPS</option></select></label><label>Video quality<select value={recordingSettings.videoBitrate} onChange={(event) => setRecordingSettings((current) => ({ ...current, videoBitrate: Number(event.target.value) }))}><option value={4000000}>Standard · 4 Mbps</option><option value={8000000}>High · 8 Mbps</option><option value={12000000}>Very high · 12 Mbps</option></select></label><label>Audio quality<select value={recordingSettings.audioBitrate} onChange={(event) => setRecordingSettings((current) => ({ ...current, audioBitrate: Number(event.target.value) }))}><option value={96000}>96 kbps</option><option value={128000}>128 kbps</option><option value={192000}>192 kbps</option></select></label><p>Changes apply to your next recording.</p></div>}</div></div>
          </div>
          {error && <p className="error-line" role="alert">{error}</p>}
          {storageWarning && <p className="storage-warning" role="status">{storageWarning}</p>}
          <p className="camera-feedback">{message}</p>
        </section>
        <section className="simple-storage">
          <div><strong>Google Drive</strong><span>{driveConnected ? "Connected. New recordings upload automatically." : "Connect to back up new recordings automatically."}</span></div>
          <button className="drive-action" onClick={() => void handleConnectDrive()} disabled={driveBusy}>{driveBusy ? "Connecting…" : driveConnected ? "Reconnect" : "Connect"}</button>
        </section>
        <section className="library-section">
          <div className="library-header"><div><h2>Your recordings <span className="recording-count">{recordings.length}</span></h2></div></div>
          {isLoading ? <p className="empty-state">Loading recordings…</p> : recordings.length === 0 ? <div className="empty-state"><div><strong>No recordings yet</strong><span>Your saved videos will appear here.</span></div></div> : <div className="recording-list">{recordings.map((recording,index)=><article className="recording-row" key={recording.id}><RecordingThumbnail onOpen={() => void openRecording(recording.id)} /><div className="recording-info"><strong>Recording {index+1}</strong><span>{new Date(recording.createdAt).toLocaleString()} · {formatTime(recording.durationSeconds)} · {formatSize(recording.sizeBytes)}</span></div><span className={recording.driveFileId ? "upload-tag uploaded" : "upload-tag"}>{recording.driveFileId ? "Uploaded" : uploadingIds.includes(recording.id) ? `Uploading ${uploadProgress[recording.id] ?? 0}%` : failedUploadIds.includes(recording.id) ? "Upload failed · retry" : "Pending backup"}</span><div className="recording-actions"><button className="text-button" onClick={() => void openRecording(recording.id)}>Preview / trim</button><button className="text-button" onClick={() => void downloadRecording(recording.id)}>Download</button><button className="text-button" disabled={uploadingIds.includes(recording.id)||Boolean(recording.driveFileId)} onClick={() => void uploadToDrive(recording.id)}>{uploadingIds.includes(recording.id)?"Uploading…":recording.driveFileId?"Uploaded":"Upload / retry"}</button><button className="text-button danger" onClick={() => void removeRecording(recording.id)}>Delete</button></div>{uploadingIds.includes(recording.id) && <div className="upload-progress"><span style={{width:`${uploadProgress[recording.id] ?? 0}%`}} /></div>}</article>)}</div>}
        </section>
      </div>
        <section className="seo-content" aria-labelledby="about-cloudcamera">
          <div className="seo-content-inner">
            <p className="seo-eyebrow">BROWSER-BASED CAMERA TOOL</p>
            <h2 id="about-cloudcamera">Record videos online with CloudCamera</h2>
            <p>CloudCamera is an online video recorder that lets you record with a supported phone or computer camera directly in your browser. There is no desktop recording app to install. Connect and authorize Google Drive before recording. Completed video segments are saved in your browser's storage and uploaded to the connected Drive when internet is available.</p>
            <div className="seo-feature-grid">
              <article><h3>Record from your browser</h3><p>Connect Google Drive, allow camera and microphone access, and start recording on a supported device.</p></article>
              <article><h3>Keep a local recording</h3><p>Completed recording segments are saved on your device in the browser, so recording does not require a continuous internet connection.</p></article>
              <article><h3>Back up to Google Drive</h3><p>Connect and authorize your Google account before recording. If a connection drops, completed local segments can retry uploading when you are online again.</p></article>
            </div>
            <div className="seo-faq">
              <h2>Online video recorder — frequently asked questions</h2>
              <h3>Can I record video online without installing software?</h3>
              <p>Yes. CloudCamera runs in a supported web browser. You need to grant camera and microphone permissions before recording.</p>
              <h3>Does CloudCamera need internet while recording?</h3>
              <p>The browser records locally, so an internet connection is not required for the camera capture itself. Internet is needed to connect to Google Drive and upload backups.</p>
              <h3>Where are my recordings saved?</h3>
              <p>Completed segments are saved in this browser on your device. If Google Drive is connected, CloudCamera can also upload those segments to your Drive account.</p>
            </div>
            <nav className="seo-landing-links" aria-label="Explore CloudCamera recording guides">
              <a href="/online-webcam-recorder/">Online webcam recorder</a>
              <a href="/record-video-online/">Record video online</a>
              <a href="/record-video-to-google-drive/">Record video to Google Drive</a>
            </nav>
          </div>
        </section>
      <footer className="app-footer"><span>© CloudCamera</span><span>Have suggestions or feedback? <a className="support-email-link" href="https://mail.google.com/mail/u/0/?view=cm&amp;fs=1&amp;to=rajsinghtech9%40gmail.com" target="_blank" rel="noopener noreferrer">Email us</a>.</span><nav><a href="/privacy/">Privacy</a><a href="/terms/">Terms</a></nav></footer>
      {selectedRecording && <div className="preview-modal" role="dialog" aria-modal="true" aria-label="Recording preview"><div className="preview-modal-card"><div className="preview-modal-header"><strong>Preview and trim</strong><button className="gate-close" onClick={() => setSelectedRecording(null)} aria-label="Close preview">×</button></div><video className="recording-player" src={selectedRecordingUrl} controls playsInline /><div className="trim-controls"><label>Start <strong>{formatTime(trimStart)}</strong><input type="range" min={0} max={selectedRecording.durationSeconds} step={1} value={trimStart} onChange={(event) => setTrimStart(Math.min(Number(event.target.value), trimEnd - 1))} /></label><label>End <strong>{formatTime(trimEnd)}</strong><input type="range" min={1} max={selectedRecording.durationSeconds} step={1} value={trimEnd} onChange={(event) => setTrimEnd(Math.max(Number(event.target.value), trimStart + 1))} /></label><p>Selected clip: {formatTime(Math.max(0, trimEnd - trimStart))}</p></div><button className="gate-connect-button" onClick={() => void downloadTrimmedRecording()} disabled={trimEnd <= trimStart}>Export trimmed clip</button><p className="trim-note">The original recording stays unchanged. Trim export uses WebM in supported browsers.</p></div></div>}
      {showConnectGate && <div className="connect-gate" role="dialog" aria-modal="true" aria-labelledby="connect-gate-title"><div className="connect-gate-card"><button className="gate-close" onClick={() => setShowConnectGate(false)} aria-label="Close">×</button><div className="gate-brand"><span className="brand-mark"><svg viewBox="0 0 32 32"><path d="M8 21.5h15.2a5.2 5.2 0 0 0 .2-10.4A7.8 7.8 0 0 0 8.7 13 4.4 4.4 0 0 0 8 21.5Z" /><path d="m12 17 3 3 6-7" /></svg></span><span className="brand-name">cloudcamera</span></div><h2 id="connect-gate-title">Connect Google Drive</h2><p>Connect your account to back up your recordings automatically.</p><button className="gate-connect-button" onClick={() => void handleGateConnect()} disabled={driveBusy}>{driveBusy ? "Connecting…" : "Connect Google Drive"}</button>{error && <p className="error-line" role="alert">{error}</p>}<button className="gate-back" onClick={() => setShowConnectGate(false)}>Cancel</button></div></div>}
    </main>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
);