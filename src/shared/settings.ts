import type { DevicePreference } from './engine-protocol.ts';

export interface Settings {
  voice: string;
  speed: number;
  readCode: boolean;
  device: DevicePreference;
}

export const DEFAULT_SETTINGS: Settings = { voice: 'af_heart', speed: 1, readCode: false, device: 'auto' };

export async function loadSettings(): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...(await chrome.storage.local.get({ ...DEFAULT_SETTINGS })) };
}

export async function saveSetting<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> {
  await chrome.storage.local.set({ [key]: value });
}
