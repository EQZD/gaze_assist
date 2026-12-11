import { contextBridge, ipcRenderer } from 'electron';
import type { GazeDesktopAPI } from './contracts';

const api: GazeDesktopAPI = {
  getHealth: () => ipcRenderer.invoke('health'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  saveCalibration: (calibration) => ipcRenderer.invoke('calibration:save', calibration),
  saveCustomPhrases: (phrases) => ipcRenderer.invoke('phrases:save', phrases),
  saveTelegram: (input) => ipcRenderer.invoke('telegram:save', input),
  recordPhrase: (id) => ipcRenderer.invoke('phrases:record', id),
  clearPhraseHistory: () => ipcRenderer.invoke('phrases:clear-history'),
  rememberWords: (words) => ipcRenderer.invoke('words:remember', words),
  getProfiles: () => ipcRenderer.invoke('profiles:get'),
  createProfile: (name) => ipcRenderer.invoke('profiles:create', name),
  switchProfile: (id) => ipcRenderer.invoke('profiles:switch', id),
  deleteProfile: (id) => ipcRenderer.invoke('profiles:delete', id),
  saveAnalytics: (run) => ipcRenderer.invoke('analytics:save', run),
  exportAnalytics: () => ipcRenderer.invoke('analytics:export'),
  getPhrases: () => ipcRenderer.invoke('phrases:get'),
  sendTestNotification: () => ipcRenderer.invoke('telegram:test'),
  sendHelpNotification: () => ipcRenderer.invoke('telegram:help'),
  setFullscreen: (enabled) => ipcRenderer.invoke('window:fullscreen', enabled),
  setAutostart: (enabled) => ipcRenderer.invoke('window:autostart', enabled),
  quit: () => ipcRenderer.send('app:quit'),
};

contextBridge.exposeInMainWorld('gaze', api);
