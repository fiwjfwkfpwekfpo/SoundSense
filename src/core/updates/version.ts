import manifest from '../../../package.json';

declare const __BUILD_LABEL__: string;
export const APP_VERSION = manifest.version + __BUILD_LABEL__;
export const APP_VERSION_CODE = manifest.versionCode * 10 + 5;
