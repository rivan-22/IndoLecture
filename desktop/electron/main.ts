import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  session,
  systemPreferences,
} from 'electron';
import { BackendManager } from './backendManager';
import { OverlayWindowManager } from './overlayWindow';
import { OverlaySettings, OverlaySubtitlePayload } from './types';

const CLICK_THROUGH_SHORTCUT = 'CommandOrControl+Shift+T';
const CLICK_THROUGH_SHORTCUT_LABEL =
  process.platform === 'darwin' ? '⌘⇧T' : 'Ctrl+Shift+T';

let mainWindow: BrowserWindow | null = null;
const backendManager = new BackendManager();

function getRendererRoute(hashRoute: string): { type: 'url' | 'file'; target: string; hash: string } {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    return { type: 'url', target: devUrl.replace(/\/$/, ''), hash: hashRoute };
  }
  return {
    type: 'file',
    target: join(__dirname, '../dist/index.html'),
    hash: hashRoute,
  };
}

const overlayManager = new OverlayWindowManager(getRendererRoute, (snapshot) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('overlay:state', snapshot);
  }
});

function getCrossPlatformMicStatus(): string {
  if (process.platform === 'darwin') {
    return systemPreferences.getMediaAccessStatus('microphone');
  }
  if (process.platform === 'win32') {
    try {
      return systemPreferences.getMediaAccessStatus('microphone');
    } catch {
      return 'prompt';
    }
  }
  return 'prompt';
}

function createMainWindow(): BrowserWindow {
  const isMac = process.platform === 'darwin';
  const win = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 960,
    minHeight: 660,
    backgroundColor: '#FFFFFF',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 16, y: 15 } : undefined,
    autoHideMenuBar: !isMac,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (!isMac) {
    win.setMenuBarVisibility(false);
  }

  const route = getRendererRoute('');
  if (route.type === 'url') {
    void win.loadURL(route.target);
  } else {
    void win.loadFile(route.target);
  }

  win.on('closed', () => {
    mainWindow = null;
    overlayManager.close();
  });

  return win;
}

function registerIpcHandlers(): void {
  ipcMain.handle('backend:getStatus', () => backendManager.getStatus());
  ipcMain.handle('backend:start', () => backendManager.start());
  ipcMain.handle('backend:restart', () => backendManager.restart());

  ipcMain.handle('mic:getStatus', () => getCrossPlatformMicStatus());

  ipcMain.handle('mic:requestAccess', async () => {
    if (process.platform === 'darwin') {
      const granted = await systemPreferences.askForMediaAccess('microphone');
      const status = systemPreferences.getMediaAccessStatus('microphone');
      return { granted, status };
    }
    // Windows and Linux do not implement askForMediaAccess; renderer getUserMedia handles access check
    const status = getCrossPlatformMicStatus();
    return { granted: status !== 'denied' && status !== 'restricted', status };
  });

  ipcMain.handle('overlay:getState', () => overlayManager.getSnapshot());
  ipcMain.handle('overlay:open', (_ev, initialSettings?: Partial<OverlaySettings>) =>
    overlayManager.open(initialSettings)
  );
  ipcMain.handle('overlay:close', () => overlayManager.close());
  ipcMain.handle('overlay:updateSettings', (_ev, patch: Partial<OverlaySettings>) =>
    overlayManager.updateSettings(patch)
  );
  ipcMain.handle('overlay:toggleClickThrough', () => overlayManager.toggleClickThrough());
  ipcMain.on('overlay:subtitle', (_ev, payload: OverlaySubtitlePayload) => {
    overlayManager.updateSubtitle(payload);
  });

  ipcMain.handle('app:getInfo', () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    clickThroughShortcut: CLICK_THROUGH_SHORTCUT,
    clickThroughShortcutLabel: CLICK_THROUGH_SHORTCUT_LABEL,
  }));
}

function setupMediaPermissions(): void {
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    if (permission === 'media') {
      if (process.platform === 'win32') {
        const status = getCrossPlatformMicStatus();
        return status !== 'denied' && status !== 'restricted';
      }
      return true;
    }
    return false;
  });

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media') {
      if (process.platform === 'darwin') {
        void systemPreferences
          .askForMediaAccess('microphone')
          .then((granted) => callback(granted))
          .catch(() => callback(false));
      } else if (process.platform === 'win32') {
        const status = getCrossPlatformMicStatus();
        callback(status !== 'denied' && status !== 'restricted');
      } else {
        callback(true);
      }
      return;
    }
    callback(false);
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  void app.whenReady().then(async () => {
    setupMediaPermissions();
    registerIpcHandlers();

    backendManager.onStatusChange((status) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('backend:status', status);
      }
    });

    mainWindow = createMainWindow();

    // Register global platform-aware shortcut (Cmd+Shift+T on macOS, Ctrl+Shift+T on Windows)
    globalShortcut.register(CLICK_THROUGH_SHORTCUT, () => {
      if (overlayManager.isOpen()) {
        overlayManager.toggleClickThrough();
      }
    });

    void backendManager.start();

    if (process.env.INDOLECTURE_SMOKE_TEST === '1') {
      void runAutomatedSmokeTest();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow();
      }
    });
  });

  async function runAutomatedSmokeTest(): Promise<void> {
    const deadline = Date.now() + 45_000;
    let status = backendManager.getStatus();
    while (Date.now() < deadline) {
      status = backendManager.getStatus();
      if (status.state === 'running' && (status.modelStatus === 'ready' || status.modelStatus === 'error')) {
        break;
      }
      if (status.state === 'error') {
        break;
      }
      await new Promise((r) => setTimeout(r, 400));
    }

    // Test Light Monochrome default, then Dark Mode toggle + Click-Through toggle
    overlayManager.open();
    await new Promise((r) => setTimeout(r, 400));
    overlayManager.updateSubtitle({
      confirmedLines: ['Selamat pagi semuanya.'],
      provisionalText: 'Hari ini kita belajar kecerdasan buatan...',
      isRecording: true,
      connectionStatus: 'connected',
      shortcutLabel: CLICK_THROUGH_SHORTCUT_LABEL,
    });
    const diagDefault = overlayManager.getWindowDiagnostics();
    overlayManager.updateSettings({ theme: 'dark', textColor: '#FFFFFF', backgroundOpacity: 0.85 });
    overlayManager.toggleClickThrough();
    const diagAfter = overlayManager.getWindowDiagnostics();

    const report = {
      platform: process.platform,
      arch: process.arch,
      shortcutLabel: CLICK_THROUGH_SHORTCUT_LABEL,
      backendPid: status.pid,
      backendManagedByApp: status.managedByApp,
      backendState: status.state,
      backendStatus: status.backendStatus,
      modelStatus: status.modelStatus,
      device: status.device,
      cudaAvailable: status.cudaAvailable,
      mpsAvailable: status.mpsAvailable,
      modelLoadTimeS: status.modelLoadTimeS,
      micStatus: getCrossPlatformMicStatus(),
      overlayDefaultLight: diagDefault,
      overlayDarkClickThrough: diagAfter,
      error: status.error,
    };

    console.log('INDOLECTURE_SMOKE_RESULT=' + JSON.stringify(report));
    await new Promise((r) => setTimeout(r, 400));
    app.quit();
  }

  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    globalShortcut.unregisterAll();
    overlayManager.close();
    void backendManager.stop().finally(() => {
      app.exit(0);
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
