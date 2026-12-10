import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'xyz.amazingzz.easyspeak',
  appName: 'EasySpeak',
  webDir: 'web/dist',
  android: {
    backgroundColor: '#FFFFFF',
    includePlugins: [
      '@capacitor/app',
      '@capacitor/local-notifications',
      '@capacitor/preferences',
      '@capacitor/splash-screen',
      '@capgo/capacitor-updater',
    ],
  },
  ios: {
    backgroundColor: '#FFFFFF',
    includePlugins: [
      '@capacitor/app',
      '@capacitor/preferences',
      '@capacitor/push-notifications',
      '@capacitor/splash-screen',
      '@capgo/capacitor-updater',
    ],
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 600,
      backgroundColor: '#FFFFFF',
      showSpinner: false,
    },
    CapacitorUpdater: {
      autoUpdate: false,
      resetWhenUpdate: true,
      statsUrl: '',
    },
    LocalNotifications: {
      iconColor: '#6434DF',
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'banner', 'list'],
    },
  },
}

export default config
