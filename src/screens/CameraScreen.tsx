import { useEffect, useRef, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  useMicrophonePermission,
  useVideoOutput,
} from 'react-native-vision-camera';
import type { Recorder } from 'react-native-vision-camera';
import {
  createRecordingSession,
  finishRecordingSession,
  getSegmentFilePath,
  saveCompletedSegment,
  listPendingSegments,
  type RecordingSession,
} from '../lib/segmentStore';
import { isUploadConfigured, uploadPendingSegments, type UploadProgress } from '../lib/uploadManager';

const SEGMENT_DURATION_SECONDS = 30;

function formatDuration(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
  const seconds = (totalSeconds % 60).toString().padStart(2, '0');
  return `${minutes}:${seconds}`;
}

export function CameraScreen() {
  const device = useCameraDevice('back');
  const videoOutput = useVideoOutput({
    enableAudio: true,
    fileType: 'mp4',
    targetResolution: { width: 1920, height: 1080 },
    targetBitRate: 8_000_000,
  });

  const cameraPermission = useCameraPermission();
  const microphonePermission = useMicrophonePermission();

  const recorderRef = useRef<Recorder | null>(null);
  const sessionRef = useRef<RecordingSession | null>(null);
  const nextSequenceRef = useRef(1);
  const stopRequestedRef = useRef(false);
  const recordingStartedAtRef = useRef<number>(0);

  const [requestingPermission, setRequestingPermission] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [segmentCount, setSegmentCount] = useState(0);
  const [pendingUploadCount, setPendingUploadCount] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [statusMessage, setStatusMessage] = useState('Camera preview ready');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const hasPermissions =
    cameraPermission.hasPermission && microphonePermission.hasPermission;

  const refreshPendingCount = async () => {
    try {
      const pending = await listPendingSegments();
      setPendingUploadCount(pending.length);
    } catch {
      // Keep the camera usable if local queue inspection fails.
    }
  };

  useEffect(() => {
    void refreshPendingCount();
  }, []);

  useEffect(() => {
    if (!isUploadConfigured) return;

    const unsubscribe = NetInfo.addEventListener((state) => {
      const online = state.isConnected && state.isInternetReachable !== false;
      if (!online) return;

      void uploadPendingSegments()
        .then(refreshPendingCount)
        .catch((error) => {
          // Keep queued media on-device; the next connectivity event or manual
          // sync action can retry it.
          console.warn('Cloudora reconnect sync could not start:', error);
        });
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!isRecording) return;

    const timer = setInterval(() => {
      setElapsedSeconds(
        Math.floor((Date.now() - recordingStartedAtRef.current) / 1000),
      );
    }, 1000);

    return () => clearInterval(timer);
  }, [isRecording]);

  const handleUploadPending = async () => {
    if (isUploading || isRecording) return;

    try {
      setIsUploading(true);
      setErrorMessage(null);
      setStatusMessage('Uploading pending segments…');

      const result = await uploadPendingSegments(setUploadProgress);
      await refreshPendingCount();
      setStatusMessage(
        result.remaining === 0
          ? 'All queued segments uploaded and verified'
          : `${result.remaining} segment(s) still need upload`,
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not upload pending segments.',
      );
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
    }
  };

  const handleRequestPermissions = async () => {
    try {
      setRequestingPermission(true);
      setErrorMessage(null);

      if (!cameraPermission.hasPermission) {
        await cameraPermission.requestPermission();
      }

      if (!microphonePermission.hasPermission) {
        await microphonePermission.requestPermission();
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not request permissions.',
      );
    } finally {
      setRequestingPermission(false);
    }
  };

  const finishCurrentSession = async (status: 'completed' | 'failed') => {
    const session = sessionRef.current;

    if (session) {
      try {
        await finishRecordingSession(session, status);
      } catch (error) {
        setErrorMessage(
          error instanceof Error
            ? `Could not save recording manifest: ${error.message}`
            : 'Could not save recording manifest.',
        );
        status = 'failed';
      }
    }

    recorderRef.current = null;
    sessionRef.current = null;
    stopRequestedRef.current = false;
    setIsRecording(false);
    setIsStarting(false);
    setIsStopping(false);
    setStatusMessage(
      status === 'completed'
        ? 'Recording saved locally'
        : 'Recording interrupted · saved segments were kept',
    );
  };

  const startNextSegment = async () => {
    const session = sessionRef.current;

    if (!session || stopRequestedRef.current) {
      await finishCurrentSession('completed');
      return;
    }

    const sequence = nextSequenceRef.current;
    nextSequenceRef.current += 1;

    try {
      const filePath = getSegmentFilePath(session, sequence);
      const recorder = await videoOutput.createRecorder({
        filePath,
        maxDuration: SEGMENT_DURATION_SECONDS,
      });

      if (stopRequestedRef.current) {
        await finishCurrentSession('completed');
        return;
      }

      recorderRef.current = recorder;

      await recorder.startRecording(
        (completedPath, reason) => {
          void handleSegmentFinished(completedPath, reason, sequence);
        },
        (error) => {
          recorderRef.current = null;
          setErrorMessage(error.message || 'The camera could not finish this segment.');
          void finishCurrentSession('failed');
        },
      );

      setStatusMessage(`Recording · segment ${sequence}`);

      // A stop tap can happen while the native recorder is starting.
      if (stopRequestedRef.current && recorder.isRecording) {
        await recorder.stopRecording();
      }
    } catch (error) {
      recorderRef.current = null;
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Could not start the next video segment.',
      );
      await finishCurrentSession('failed');
    }
  };

  const handleSegmentFinished = async (
    filePath: string,
    reason: string,
    sequence: number,
  ) => {
    recorderRef.current = null;
    const session = sessionRef.current;

    if (!session) return;

    try {
      const segment = await saveCompletedSegment(session, sequence, filePath);
      setSegmentCount(sequence);
      await refreshPendingCount();
      if (isUploadConfigured) {
        void uploadPendingSegments()
          .then(refreshPendingCount)
          .catch((error) => {
            setErrorMessage(error instanceof Error ? error.message : 'Cloud upload could not start.');
          });
      }
      setStatusMessage(
        `Saved segment ${sequence} · ${(segment.sizeBytes / (1024 * 1024)).toFixed(1)} MB`,
      );

      if (
        !stopRequestedRef.current &&
        (reason === 'max-duration' || reason === 'max-file-size')
      ) {
        await startNextSegment();
        return;
      }

      await finishCurrentSession('completed');
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? `Could not save segment metadata: ${error.message}`
          : 'Could not save segment metadata.',
      );
      await finishCurrentSession('failed');
    }
  };

  const startRecording = async () => {
    if (!device || isRecording || isStarting || isStopping) return;

    try {
      setIsStarting(true);
      setErrorMessage(null);
      setStatusMessage('Preparing recording…');
      setElapsedSeconds(0);
      setSegmentCount(0);
      stopRequestedRef.current = false;
      nextSequenceRef.current = 1;

      const { session } = await createRecordingSession();
      sessionRef.current = session;
      recordingStartedAtRef.current = Date.now();

      await startNextSegment();

      if (sessionRef.current) {
        setIsRecording(true);
        setStatusMessage('Recording · segment 1');
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not start recording.',
      );
      await finishCurrentSession('failed');
    } finally {
      setIsStarting(false);
    }
  };

  const stopRecording = async () => {
    if (!isRecording || isStopping) return;

    stopRequestedRef.current = true;
    setIsStopping(true);
    setStatusMessage('Finishing current segment…');

    const recorder = recorderRef.current;

    if (recorder?.isRecording) {
      try {
        await recorder.stopRecording();
      } catch (error) {
        setIsStopping(false);
        setErrorMessage(
          error instanceof Error ? error.message : 'Could not stop recording.',
        );
      }
    }
    // If a segment is being prepared, its start routine sees stopRequestedRef
    // and finishes without starting another segment.
  };

  if (!hasPermissions) {
    return (
      <View style={styles.permissionScreen}>
        <View style={styles.brandMark}>
          <Text style={styles.brandMarkText}>C</Text>
        </View>
        <Text style={styles.title}>Cloudora</Text>
        <Text style={styles.subtitle}>Capture without limits.</Text>
        <Text style={styles.permissionMessage}>
          Cloudora needs camera and microphone access to record video with sound.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={handleRequestPermissions}
          disabled={requestingPermission}
          style={({ pressed }) => [
            styles.permissionButton,
            pressed && styles.buttonPressed,
          ]}
        >
          {requestingPermission ? (
            <ActivityIndicator color="#07110D" />
          ) : (
            <Text style={styles.permissionButtonText}>Allow camera and microphone</Text>
          )}
        </Pressable>
        {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}
        {!cameraPermission.canRequestPermission ||
        !microphonePermission.canRequestPermission ? (
          <Pressable onPress={() => Linking.openSettings()} style={styles.settingsButton}>
            <Text style={styles.settingsButtonText}>Open device settings</Text>
          </Pressable>
        ) : null}
        <Text style={styles.footerNote}>
          Segments are saved locally. Cloud upload is not connected yet.
        </Text>
      </View>
    );
  }

  if (!device) {
    return (
      <View style={styles.loadingScreen}>
        <ActivityIndicator color="#A7F3D0" size="large" />
        <Text style={styles.loadingText}>Looking for a camera…</Text>
      </View>
    );
  }

  return (
    <View style={styles.cameraContainer}>
      <Camera
        style={StyleSheet.absoluteFill}
        device={device}
        isActive
        outputs={[videoOutput]}
        constraints={[
          { fps: 30 },
          { resolutionBias: videoOutput },
        ]}
        enableNativeZoomGesture
        enableNativeTapToFocusGesture
      />

      <View style={styles.topBar}>
        <View>
          <Text style={styles.brandName}>Cloudora</Text>
          <Text style={styles.tagline}>Capture without limits.</Text>
        </View>
        <View style={styles.qualityPill}>
          <Text style={styles.qualityText}>1080p target · 30 FPS</Text>
        </View>
      </View>

      <View style={styles.bottomPanel}>
        <View style={styles.statusRow}>
          <View
            style={[
              styles.statusDot,
              isRecording && styles.recordingDot,
            ]}
          />
          <Text style={styles.statusText}>
            {isRecording ? statusMessage : statusMessage}
          </Text>
          {isRecording ? (
            <Text style={styles.timer}>{formatDuration(elapsedSeconds)}</Text>
          ) : null}
        </View>

        {errorMessage ? (
          <Text style={styles.errorText}>{errorMessage}</Text>
        ) : null}

        <View style={styles.recordingControls}>
          <View style={styles.controlSpacer}>
            {isRecording ? (
              <Text style={styles.segmentCount}>{segmentCount} saved</Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isRecording ? 'Stop recording' : 'Start recording'}
            onPress={isRecording ? stopRecording : startRecording}
            disabled={isStarting || isStopping}
            style={({ pressed }) => [
              styles.recordButtonOuter,
              pressed && styles.buttonPressed,
              (isStarting || isStopping) && styles.disabledButton,
            ]}
          >
            {isStarting || isStopping ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <View
                style={[
                  styles.recordButtonInner,
                  isRecording && styles.stopButtonInner,
                ]}
              />
            )}
          </Pressable>
          <View style={styles.controlSpacer}>
            {isRecording ? (
              <Text style={styles.segmentCount}>30s segments</Text>
            ) : null}
          </View>
        </View>

        <Text style={styles.helperText}>
          {isRecording
            ? 'Completed segments are saved on this device.'
            : 'Tap the red button to start segmented local recording.'}
        </Text>
        {!isRecording && pendingUploadCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={handleUploadPending}
            disabled={isUploading}
            style={({ pressed }) => [
              styles.syncButton,
              pressed && styles.buttonPressed,
              isUploading && styles.disabledButton,
            ]}
          >
            {isUploading ? (
              <ActivityIndicator color="#06281B" />
            ) : (
              <Text style={styles.syncButtonText}>
                Upload {pendingUploadCount} pending segment(s)
              </Text>
            )}
          </Pressable>
        ) : null}
        {isUploading && uploadProgress ? (
          <Text style={styles.uploadProgress}>
            Uploading {uploadProgress.completed} of {uploadProgress.total}
            {uploadProgress.currentFile ? ` · ${uploadProgress.currentFile}` : ''}
          </Text>
        ) : null}
        <Text style={styles.cloudNote}>
          {pendingUploadCount > 0
            ? `${pendingUploadCount} segment(s) safely waiting for cloud upload`
            : 'Cloud upload is not configured yet.'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  cameraContainer: {
    flex: 1,
    backgroundColor: '#080A0F',
    justifyContent: 'space-between',
  },
  topBar: {
    paddingTop: 64,
    paddingHorizontal: 24,
    paddingBottom: 24,
    backgroundColor: 'rgba(8, 10, 15, 0.48)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandName: {
    color: '#FFFFFF',
    fontSize: 25,
    fontWeight: '800',
    letterSpacing: -0.8,
  },
  tagline: {
    color: '#B8C0CC',
    fontSize: 12,
    marginTop: 3,
  },
  qualityPill: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.24)',
    backgroundColor: 'rgba(8,10,15,0.55)',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  qualityText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  bottomPanel: {
    paddingHorizontal: 24,
    paddingTop: 22,
    paddingBottom: 34,
    backgroundColor: 'rgba(8, 10, 15, 0.82)',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 24,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#4ADE80',
  },
  recordingDot: {
    backgroundColor: '#F87171',
  },
  statusText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 12,
    flex: 1,
  },
  timer: {
    color: '#FFFFFF',
    fontSize: 14,
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
  },
  recordingControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 24,
    marginBottom: 18,
  },
  controlSpacer: {
    width: 82,
    minHeight: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentCount: {
    color: '#A7F3D0',
    fontSize: 10,
    textAlign: 'center',
  },
  recordButtonOuter: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordButtonInner: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#EF4444',
  },
  stopButtonInner: {
    width: 27,
    height: 27,
    borderRadius: 6,
    backgroundColor: '#EF4444',
  },
  disabledButton: {
    opacity: 0.6,
  },
  helperText: {
    color: '#D1D5DB',
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
  syncButton: {
    minHeight: 42,
    borderRadius: 12,
    backgroundColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 16,
    paddingHorizontal: 14,
  },
  syncButtonText: {
    color: '#06281B',
    fontSize: 12,
    fontWeight: '800',
  },
  uploadProgress: {
    color: '#A7F3D0',
    fontSize: 10,
    textAlign: 'center',
    marginTop: 8,
  },
  cloudNote: {
    color: '#7E8998',
    fontSize: 10,
    lineHeight: 15,
    textAlign: 'center',
    marginTop: 8,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 12,
  },
  permissionScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    backgroundColor: '#080A0F',
  },
  brandMark: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#A7F3D0',
    marginBottom: 18,
  },
  brandMarkText: {
    color: '#06281B',
    fontSize: 32,
    fontWeight: '900',
  },
  title: {
    color: '#FFFFFF',
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -1,
  },
  subtitle: {
    color: '#A7F3D0',
    fontSize: 14,
    marginTop: 6,
  },
  permissionMessage: {
    color: '#A8B0BC',
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    marginTop: 36,
    marginBottom: 20,
  },
  permissionButton: {
    minHeight: 50,
    minWidth: 220,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#A7F3D0',
    borderRadius: 14,
    paddingHorizontal: 20,
  },
  permissionButtonText: {
    color: '#06281B',
    fontSize: 13,
    fontWeight: '800',
  },
  settingsButton: {
    marginTop: 16,
    padding: 10,
  },
  settingsButtonText: {
    color: '#A7F3D0',
    fontSize: 13,
    fontWeight: '700',
  },
  buttonPressed: {
    opacity: 0.82,
  },
  footerNote: {
    maxWidth: 280,
    color: '#707987',
    fontSize: 11,
    lineHeight: 17,
    textAlign: 'center',
    marginTop: 28,
  },
  loadingScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    backgroundColor: '#080A0F',
  },
  loadingText: {
    color: '#D1D5DB',
    fontSize: 13,
  },
});
