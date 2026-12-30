import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  Camera,
  useCameraPermission,
} from 'react-native-vision-camera';

export function CameraScreen() {
  const { hasPermission, requestPermission } = useCameraPermission();
  const [requestingPermission, setRequestingPermission] = useState(false);

  const handleRequestPermission = async () => {
    try {
      setRequestingPermission(true);
      await requestPermission();
    } finally {
      setRequestingPermission(false);
    }
  };

  if (!hasPermission) {
    return (
      <View style={styles.permissionScreen}>
        <View style={styles.brandMark}>
          <Text style={styles.brandMarkText}>C</Text>
        </View>
        <Text style={styles.title}>Cloudora</Text>
        <Text style={styles.subtitle}>
          Capture without limits.
        </Text>
        <Text style={styles.permissionMessage}>
          Allow camera access to set up your recording preview.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={handleRequestPermission}
          disabled={requestingPermission}
          style={({ pressed }) => [
            styles.permissionButton,
            pressed && styles.buttonPressed,
          ]}
        >
          {requestingPermission ? (
            <ActivityIndicator color="#07110D" />
          ) : (
            <Text style={styles.permissionButtonText}>Allow camera access</Text>
          )}
        </Pressable>
        <Text style={styles.footerNote}>
          Your recordings will stay on this device until a cloud upload is confirmed.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.cameraContainer}>
      <Camera
        style={StyleSheet.absoluteFill}
        device="back"
        isActive
      />

      <View style={styles.topBar}>
        <View>
          <Text style={styles.brandName}>Cloudora</Text>
          <Text style={styles.tagline}>Capture without limits.</Text>
        </View>
        <View style={styles.qualityPill}>
          <Text style={styles.qualityText}>1080p · 30 FPS</Text>
        </View>
      </View>

      <View style={styles.bottomPanel}>
        <View style={styles.statusRow}>
          <View style={styles.statusDot} />
          <Text style={styles.statusText}>Camera preview ready</Text>
        </View>
        <Text style={styles.helperText}>
          Recording controls and cloud upload are the next milestone.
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
    paddingBottom: 38,
    backgroundColor: 'rgba(8, 10, 15, 0.78)',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#4ADE80',
  },
  statusText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  helperText: {
    color: '#A8B0BC',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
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
    fontSize: 14,
    fontWeight: '800',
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
});
