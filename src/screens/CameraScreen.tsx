import { useEffect, useRef, useState } from 'react';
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
  const recordingStartedAtRef = useRef<number>(0);

  const [requestingPermission, setRequestingPermission] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [statusMessage, setStatusMessage] = useState('Camera preview ready');
  const [savedVideoPath, setSavedVideoPath] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const hasPermissions =
    cameraPermission.hasPermission && microphonePermission.hasPermission;

  useEffect(() => {
    if (!isRecording) return;

    const timer = setInterval(() => {
      setElapsedSeconds(
        Math.floor((Date.now() - recordingStartedAtRef.current) / 1000),
      );
    }, 1000);

    return () => clearInterval(timer);
  }, [isRecording]);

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

  const startRecording = async () => {
    if (!device || isRecording || isStarting || isStopping) return;

    try {
      setIsStarting(true);
      setErrorMessage(null);
      setSavedVideoPath(null);
      setStatusMessage('Preparing recorder…');
      setElapsedSeconds(0);

      // VisionCamera v5 recorders are single-use. Create a fresh one per take.
      const recorder = await videoOutput.createRecorder({});
      recorderRef.current = recorder;

      await recorder.startRecording(
        (filePath) => {
          recorderRef.current = null;
          setIsRecording(false);
          setIsStopping(false);
          setIsStarting(false);
          setSavedVideoPath(filePath);
          setStatusMessage('Recording saved on this device');
        },
        (error) => {
          recorderRef.current = null;
          setIsRecording(false);
          setIsStopping(false);
          setIsStarting(false);
          setStatusMessage('Recording failed');
          setErrorMessage(error.message || 'The camera could not finish recording.');
        },
      );

      recordingStartedAtRef.current = Date.now();
      setIsRecording(true);
      setStatusMessage('Recording locally · Cloud upload not connected yet');
    } catch (error) {
      recorderRef.current = null;
      setIsRecording(false);
      setIsStarting(false);
      setStatusMessage('Could not start recording');
      setErrorMessage(
        error instanceof Error ? error.message : 'An unexpected camera error occurred.',
      );
    } finally {
      setIsStarting(false);
    }
  };

  const stopRecording = async () => {
    const recorder = recorderRef.current;
    if (!recorder || !isRecording || isStopping) return;

    try {
      setIsStopping(true);
      setStatusMessage('Finishing video…');
      await recorder.stopRecording();
      // The finished callback updates the UI after the file is fully written.
    } catch (error) {
      setIsStopping(false);
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not stop the recording.',
      );
    }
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
          Cloud upload is not connected yet. Your first test recordings are saved locally.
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
            {isRecording ? 'Recording' : statusMessage}
          </Text>
          {isRecording ? (
            <Text style={styles.timer}>{formatDuration(elapsedSeconds)}</Text>
          ) : null}
        </View>

        {errorMessage ? (
          <Text style={styles.errorText}>{errorMessage}</Text>
        ) : null}

        <View style={styles.recordingControls}>
          <View style={styles.controlSpacer} />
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
            {savedVideoPath ? (
              <Text style={styles.savedLabel}>Saved locally</Text>
            ) : null}
          </View>
        </View>

        <Text style={styles.helperText}>
          {isRecording
            ? 'Your video is being saved on this device.'
            : 'Tap the red button to start a local test recording.'}
        </Text>
        {savedVideoPath ? (
          <Text numberOfLines={2} style={styles.filePath}>
            {savedVideoPath}
          </Text>
        ) : null}
        <Text style={styles.cloudNote}>
          Cloud upload and offline recovery are the next milestone.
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
    fontSize: 13,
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
    width: 72,
    minHeight: 20,
    alignItems: 'center',
    justifyContent: 'center',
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
  savedLabel: {
    color: '#A7F3D0',
    fontSize: 10,
    textAlign: 'center',
  },
  helperText: {
    color: '#D1D5DB',
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
  cloudNote: {
    color: '#7E8998',
    fontSize: 10,
    lineHeight: 15,
    textAlign: 'center',
    marginTop: 8,
  },
  filePath: {
    color: '#A7F3D0',
    fontSize: 10,
    lineHeight: 15,
    marginTop: 8,
    textAlign: 'center',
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
