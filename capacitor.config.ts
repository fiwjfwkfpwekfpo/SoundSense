import type { CapacitorConfig } from '@capacitor/cli';
import app from './config/app.json';
const config: CapacitorConfig = {
  ...app, webDir: 'dist',
  // Capacitor logs every bridge call with its full payload on the Android UI thread;
  // multi-megabyte state writes made that log call freeze input for seconds (ANR).
  loggingBehavior: 'none',
  android: { allowMixedContent: false, webContentsDebuggingEnabled: false },
};
export default config;
