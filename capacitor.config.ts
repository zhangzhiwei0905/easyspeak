import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'xyz.amazingzz.easyspeak',
  appName: 'EasySpeak',
  webDir: 'web/dist',
  android: {
    backgroundColor: '#FFFFFF',
  },
  ios: {
    backgroundColor: '#FFFFFF',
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
  },
}

export default config
