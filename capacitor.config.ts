import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.metafoco.android',
  appName: 'META',
  webDir: 'dist',
  android: { allowMixedContent: false },
  plugins: {
    SplashScreen: { backgroundColor: '#111312', launchAutoHide: false, showSpinner: false },
  },
};

export default config;
