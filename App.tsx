import { StatusBar } from 'react-native';

import { CameraScreen } from './src/screens/CameraScreen';

export default function App() {
  return (
    <>
      <StatusBar barStyle="light-content" backgroundColor="#080A0F" />
      <CameraScreen />
    </>
  );
}
