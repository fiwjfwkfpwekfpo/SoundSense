import { registerPlugin } from '@capacitor/core';

/** Android: requests that HttpURLConnection cannot make (PUT, PATCH, PROPFIND) go through OkHttp. */
interface NativeCloud {
  request(options: { id: string; url: string; method: string; headers?: Readonly<Record<string, string>>; body?: string }): Promise<{ status: number; text: string }>;
  cancel(options: { id: string }): Promise<void>;
}
export const nativeCloud = registerPlugin<NativeCloud>('CloudConnection');
