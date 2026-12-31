import type { CapacitorConfig } from '@capacitor/cli';

// QA builds may opt into the http local scheme so the Capacitor WebView
// (http://localhost) talks to the same-device Termux backend without mixed-content
// ambiguity. Release builds keep the Capacitor default (https://localhost).
const qaAndroidScheme = process.env.CAPACITOR_ANDROID_SCHEME?.trim();

const config: CapacitorConfig = {
  appId: 'app.metafoco.android',
  appName: 'META',
  webDir: 'dist',
  ...(qaAndroidScheme ? { server: { androidScheme: qaAndroidScheme } } : {}),
  android: {
    allowMixedContent: false,
    backgroundColor: '#111312',
  },
  plugins: {
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
      style: 'DARK',
      hidden: false,
    },
    SplashScreen: {
      launchShowDuration: 900,
      launchAutoHide: true,
      backgroundColor: '#111312',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
  },
};

export default config;
