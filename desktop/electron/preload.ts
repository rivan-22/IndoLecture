import { contextBridge, ipcRenderer } from 'electron';
import {
  BackendStatusPayload,
  OverlaySettings,
  OverlayStateSnapshot,
  OverlaySubtitlePayload,
} from './types';

export interface IndoLectureBridge {
  getAppInfo: () => Promise<{
    name: string;
    version: string;
    platform: string;
    arch: string;
    clickThroughShortcut: string;
    clickThroughShortcutLabel: string;
  }>;
  getBackendStatus: () => Promise<BackendStatusPayload>;
  startBackend: () => Promise<BackendStatusPayload>;
  restartBackend: () => Promise<BackendStatusPayload>;
  onBackendStatus: (callback: (status: BackendStatusPayload) => void) => () => void;
  getMicStatus: () => Promise<string>;
  requestMicAccess: () => Promise<{ granted: boolean; status: string }>;
  getOverlayState: () => Promise<OverlayStateSnapshot>;
  openOverlay: (settings?: Partial<OverlaySettings>) => Promise<OverlayStateSnapshot>;
  closeOverlay: () => Promise<OverlayStateSnapshot>;
  updateOverlaySettings: (patch: Partial<OverlaySettings>) => Promise<OverlayStateSnapshot>;
  toggleOverlayClickThrough: () => Promise<OverlayStateSnapshot>;
  sendOverlaySubtitle: (payload: OverlaySubtitlePayload) => void;
  onOverlayState: (callback: (snapshot: OverlayStateSnapshot) => void) => () => void;
  onOverlaySettings: (callback: (settings: OverlaySettings) => void) => () => void;
  onOverlaySubtitle: (callback: (payload: OverlaySubtitlePayload) => void) => () => void;
}

const bridge: IndoLectureBridge = {
  getAppInfo: () => ipcRenderer.invoke('app:getInfo'),
  getBackendStatus: () => ipcRenderer.invoke('backend:getStatus'),
  startBackend: () => ipcRenderer.invoke('backend:start'),
  restartBackend: () => ipcRenderer.invoke('backend:restart'),
  onBackendStatus: (callback) => {
    const handler = (_ev: Electron.IpcRendererEvent, status: BackendStatusPayload) => callback(status);
    ipcRenderer.on('backend:status', handler);
    return () => ipcRenderer.removeListener('backend:status', handler);
  },
  getMicStatus: () => ipcRenderer.invoke('mic:getStatus'),
  requestMicAccess: () => ipcRenderer.invoke('mic:requestAccess'),
  getOverlayState: () => ipcRenderer.invoke('overlay:getState'),
  openOverlay: (settings) => ipcRenderer.invoke('overlay:open', settings),
  closeOverlay: () => ipcRenderer.invoke('overlay:close'),
  updateOverlaySettings: (patch) => ipcRenderer.invoke('overlay:updateSettings', patch),
  toggleOverlayClickThrough: () => ipcRenderer.invoke('overlay:toggleClickThrough'),
  sendOverlaySubtitle: (payload) => ipcRenderer.send('overlay:subtitle', payload),
  onOverlayState: (callback) => {
    const handler = (_ev: Electron.IpcRendererEvent, state: OverlayStateSnapshot) => callback(state);
    ipcRenderer.on('overlay:state', handler);
    return () => ipcRenderer.removeListener('overlay:state', handler);
  },
  onOverlaySettings: (callback) => {
    const handler = (_ev: Electron.IpcRendererEvent, settings: OverlaySettings) => callback(settings);
    ipcRenderer.on('overlay:settings', handler);
    return () => ipcRenderer.removeListener('overlay:settings', handler);
  },
  onOverlaySubtitle: (callback) => {
    const handler = (_ev: Electron.IpcRendererEvent, payload: OverlaySubtitlePayload) => callback(payload);
    ipcRenderer.on('overlay:subtitle', handler);
    return () => ipcRenderer.removeListener('overlay:subtitle', handler);
  },
};

contextBridge.exposeInMainWorld('indoLecture', bridge);
