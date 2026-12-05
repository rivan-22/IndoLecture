import { join } from 'node:path';
import { BrowserWindow, screen } from 'electron';
import { OverlaySettings, OverlayStateSnapshot, OverlaySubtitlePayload } from './types';

export const DEFAULT_OVERLAY_SETTINGS: OverlaySettings = {
  theme: 'light',
  fontSize: 28,
  textColor: '#111111',
  backgroundOpacity: 0.92,
  maxLines: 3,
  width: 860,
  height: 168,
  position: 'bottom',
  clickThrough: false,
};

export class OverlayWindowManager {
  private window: BrowserWindow | null = null;
  private settings: OverlaySettings = { ...DEFAULT_OVERLAY_SETTINGS };
  private lastSubtitle: OverlaySubtitlePayload = {
    confirmedLines: [],
    provisionalText: '',
    isRecording: false,
    connectionStatus: 'disconnected',
  };
  private onStateChanged: (snapshot: OverlayStateSnapshot) => void;
  private getRendererUrl: (hashRoute: string) => { type: 'url' | 'file'; target: string; hash: string };

  constructor(
    getRendererUrl: (hashRoute: string) => { type: 'url' | 'file'; target: string; hash: string },
    onStateChanged: (snapshot: OverlayStateSnapshot) => void
  ) {
    this.getRendererUrl = getRendererUrl;
    this.onStateChanged = onStateChanged;
  }

  getSnapshot(): OverlayStateSnapshot {
    return {
      isOpen: this.isOpen(),
      settings: { ...this.settings },
    };
  }

  isOpen(): boolean {
    return this.window !== null && !this.window.isDestroyed();
  }

  getWindowDiagnostics(): {
    isOpen: boolean;
    alwaysOnTop: boolean;
    resizable: boolean;
    clickThrough: boolean;
    theme: string;
    bounds: Electron.Rectangle | null;
  } {
    if (!this.window || this.window.isDestroyed()) {
      return {
        isOpen: false,
        alwaysOnTop: false,
        resizable: false,
        clickThrough: this.settings.clickThrough,
        theme: this.settings.theme,
        bounds: null,
      };
    }
    return {
      isOpen: true,
      alwaysOnTop: this.window.isAlwaysOnTop(),
      resizable: this.window.isResizable(),
      clickThrough: this.settings.clickThrough,
      theme: this.settings.theme,
      bounds: this.window.getBounds(),
    };
  }

  private getTargetDisplay(): Electron.Display {
    if (this.window && !this.window.isDestroyed()) {
      return screen.getDisplayMatching(this.window.getBounds());
    }
    try {
      return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    } catch {
      return screen.getPrimaryDisplay();
    }
  }

  private computeBounds(settings: OverlaySettings): { x: number; y: number; width: number; height: number } {
    const display = this.getTargetDisplay();
    const { x: waX, y: waY, width: waW, height: waH } = display.workArea;
    const width = Math.max(360, Math.min(waW - 40, Math.round(settings.width)));
    const height = Math.max(96, Math.min(480, Math.round(settings.height)));
    const x = Math.round(waX + (waW - width) / 2);

    if (settings.position === 'top') {
      return { x, y: Math.round(waY + 24), width, height };
    }
    return { x, y: Math.round(waY + waH - height - 28), width, height };
  }

  open(initialSettings?: Partial<OverlaySettings>): OverlayStateSnapshot {
    if (initialSettings) {
      this.settings = { ...this.settings, ...initialSettings };
    }

    if (this.isOpen() && this.window) {
      this.window.showInactive();
      this.applyWindowSettings(false);
      this.pushToOverlay();
      this.emitState();
      return this.getSnapshot();
    }

    const bounds = this.computeBounds(this.settings);
    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      minWidth: 360,
      minHeight: 96,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: true,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    this.applyPlatformStacking(win);
    this.window = win;

    const route = this.getRendererUrl('overlay');
    if (route.type === 'url') {
      void win.loadURL(`${route.target}#/${route.hash}`);
    } else {
      void win.loadFile(route.target, { hash: `/${route.hash}` });
    }

    win.webContents.once('did-finish-load', () => {
      this.applyWindowSettings(false);
      this.pushToOverlay();
    });

    win.on('resize', () => {
      if (!this.window || this.window.isDestroyed()) return;
      const [w, h] = this.window.getSize();
      if (w !== this.settings.width || h !== this.settings.height) {
        this.settings = { ...this.settings, width: w, height: h };
        this.emitState();
      }
    });

    win.on('moved', () => {
      if (this.settings.position !== 'custom') {
        this.settings = { ...this.settings, position: 'custom' };
        this.emitState();
      }
    });

    win.on('closed', () => {
      this.window = null;
      this.emitState();
    });

    this.applyWindowSettings(false);
    this.emitState();
    return this.getSnapshot();
  }

  close(): OverlayStateSnapshot {
    if (this.window && !this.window.isDestroyed()) {
      this.window.close();
      this.window = null;
    }
    this.emitState();
    return this.getSnapshot();
  }

  updateSettings(patch: Partial<OverlaySettings>): OverlayStateSnapshot {
    const positionChanged = patch.position !== undefined && patch.position !== this.settings.position;
    const sizeChanged =
      (patch.width !== undefined && patch.width !== this.settings.width) ||
      (patch.height !== undefined && patch.height !== this.settings.height);

    this.settings = { ...this.settings, ...patch };
    this.applyWindowSettings(positionChanged || sizeChanged);
    this.pushToOverlay();
    this.emitState();
    return this.getSnapshot();
  }

  toggleClickThrough(): OverlayStateSnapshot {
    return this.updateSettings({ clickThrough: !this.settings.clickThrough });
  }

  updateSubtitle(payload: OverlaySubtitlePayload): void {
    this.lastSubtitle = payload;
    if (this.isOpen() && this.window) {
      this.window.webContents.send('overlay:subtitle', payload);
    }
  }

  private applyPlatformStacking(win: BrowserWindow): void {
    if (process.platform === 'darwin') {
      // macOS: remain visible above PowerPoint/Keynote including fullscreen Spaces
      win.setAlwaysOnTop(true, 'screen-saver', 1);
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    } else if (process.platform === 'win32') {
      // Windows: 'screen-saver' level elevates z-order above standard desktop & windowed presentation windows
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setSkipTaskbar(true);
    } else {
      win.setAlwaysOnTop(true, 'floating');
    }
  }

  private applyWindowSettings(updateBounds: boolean): void {
    if (!this.window || this.window.isDestroyed()) return;

    this.window.setIgnoreMouseEvents(this.settings.clickThrough, { forward: true });

    // On Windows, disabling focusability during click-through avoids stealing focus from slides
    if (process.platform === 'win32') {
      this.window.setFocusable(!this.settings.clickThrough);
    }

    this.applyPlatformStacking(this.window);

    if (updateBounds) {
      if (this.settings.position === 'custom') {
        const current = this.window.getBounds();
        this.window.setBounds({
          x: current.x,
          y: current.y,
          width: Math.max(360, Math.round(this.settings.width)),
          height: Math.max(96, Math.round(this.settings.height)),
        });
      } else {
        this.window.setBounds(this.computeBounds(this.settings));
      }
    }
  }

  private pushToOverlay(): void {
    if (!this.isOpen() || !this.window) return;
    this.window.webContents.send('overlay:settings', { ...this.settings });
    this.window.webContents.send('overlay:subtitle', { ...this.lastSubtitle });
  }

  private emitState(): void {
    this.onStateChanged(this.getSnapshot());
  }
}
