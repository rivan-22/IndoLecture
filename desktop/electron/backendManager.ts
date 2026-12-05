import { ChildProcess, spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app } from 'electron';
import { BackendStatusPayload } from './types';

interface HealthJson {
  status: string;
  backend_status: string;
  model_status: string;
  device: string;
  cuda_available?: boolean;
  cuda_device_name?: string | null;
  mps_available: boolean;
  model_path: string;
  model_load_time_s: number | null;
  fallback_reason: string | null;
  error: string | null;
}

const BACKEND_HOST = '127.0.0.1';
const BACKEND_PORT = Number(process.env.INDOLECTURE_PORT || 8765);
const MAX_LOG_LINES = 50;
const IS_WINDOWS = process.platform === 'win32';

export class BackendManager {
  private child: ChildProcess | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private isShuttingDown = false;
  private startPromise: Promise<BackendStatusPayload> | null = null;
  private logs: string[] = [];
  private listeners: Set<(status: BackendStatusPayload) => void> = new Set();

  private status: BackendStatusPayload = {
    state: 'stopped',
    managedByApp: false,
    url: `http://${BACKEND_HOST}:${BACKEND_PORT}`,
    wsUrl: `ws://${BACKEND_HOST}:${BACKEND_PORT}/ws/transcription`,
    pid: null,
    backendStatus: 'stopped',
    modelStatus: 'idle',
    device: 'unknown',
    cudaAvailable: false,
    cudaDeviceName: null,
    mpsAvailable: false,
    modelPath: '',
    modelLoadTimeS: null,
    fallbackReason: null,
    error: null,
    lastLogs: [],
  };

  onStatusChange(listener: (status: BackendStatusPayload) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getStatus(): BackendStatusPayload {
    return { ...this.status, lastLogs: [...this.logs] };
  }

  private emit(): void {
    const snapshot = this.getStatus();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private appendLog(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    this.logs.push(trimmed);
    if (this.logs.length > MAX_LOG_LINES) {
      this.logs = this.logs.slice(-MAX_LOG_LINES);
    }
  }

  private resolveBackendDir(): string {
    if (app.isPackaged) {
      const resourceBackend = join(process.resourcesPath, 'backend');
      if (existsSync(resourceBackend)) {
        return resourceBackend;
      }
      // Allow packaged Electron app in local workspace to find sibling backend/ directory
      const adjacentCandidates = [
        resolve(app.getPath('exe'), '../../backend'),
        resolve(process.cwd(), 'backend'),
        resolve(process.cwd(), '../backend'),
      ];
      for (const candidate of adjacentCandidates) {
        if (existsSync(join(candidate, 'app', 'main.py'))) {
          return candidate;
        }
      }
      return resourceBackend;
    }

    // In dev/compiled local runs, __dirname is desktop/dist-electron
    const candidates = [
      resolve(__dirname, '../../backend'),
      resolve(process.cwd(), '../backend'),
      resolve(process.cwd(), 'backend'),
    ];
    for (const candidate of candidates) {
      if (existsSync(join(candidate, 'app', 'main.py'))) {
        return candidate;
      }
    }
    return candidates[0];
  }

  private resolveBundledBinary(backendDir: string): string | null {
    const binName = IS_WINDOWS ? 'indolecture-backend.exe' : 'indolecture-backend';
    const candidates = [
      join(backendDir, 'indolecture-backend', binName),
      join(backendDir, binName),
    ];
    for (const candidate of candidates) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  private resolveLaunchCommand(backendDir: string): { command: string; args: string[]; cwd: string } {
    const uvicornArgs = [
      '-m',
      'uvicorn',
      'app.main:app',
      '--host',
      BACKEND_HOST,
      '--port',
      String(BACKEND_PORT),
    ];

    // 1. Packaged native PyInstaller binary (must be built on the target OS)
    if (app.isPackaged) {
      const bundled = this.resolveBundledBinary(backendDir);
      if (bundled) {
        return { command: bundled, args: [], cwd: backendDir };
      }
    }

    // 2. Explicit environment override
    const envPython = process.env.INDOLECTURE_PYTHON;
    if (envPython && existsSync(envPython)) {
      return { command: envPython, args: uvicornArgs, cwd: backendDir };
    }

    // 3. Platform-appropriate project virtual environment
    const venvPython = IS_WINDOWS
      ? join(backendDir, '.venv', 'Scripts', 'python.exe')
      : join(backendDir, '.venv', 'bin', 'python');
    if (existsSync(venvPython)) {
      return { command: venvPython, args: uvicornArgs, cwd: backendDir };
    }

    // 4. Platform-aware PATH fallback
    if (IS_WINDOWS) {
      const pyLauncher = spawnSync('py', ['-3.11', '--version'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      if (pyLauncher.status === 0) {
        return { command: 'py', args: ['-3.11', ...uvicornArgs], cwd: backendDir };
      }
      return { command: 'python', args: uvicornArgs, cwd: backendDir };
    }

    return { command: 'python3', args: uvicornArgs, cwd: backendDir };
  }

  private async fetchHealth(timeoutMs = 1500): Promise<HealthJson | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${this.status.url}/health`, {
        signal: controller.signal,
      });
      if (!response.ok) return null;
      return (await response.json()) as HealthJson;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private applyHealth(health: HealthJson): void {
    const hasError = health.model_status === 'error' || health.backend_status === 'error';
    this.status = {
      ...this.status,
      state: hasError ? 'error' : 'running',
      backendStatus: health.backend_status,
      modelStatus: health.model_status,
      device: health.device,
      cudaAvailable: Boolean(health.cuda_available),
      cudaDeviceName: health.cuda_device_name ?? null,
      mpsAvailable: Boolean(health.mps_available),
      modelPath: health.model_path,
      modelLoadTimeS: health.model_load_time_s,
      fallbackReason: health.fallback_reason,
      error: health.error,
    };
    this.emit();
  }

  private startHealthPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(async () => {
      if (this.isShuttingDown) return;
      const health = await this.fetchHealth(1200);
      if (health) {
        this.applyHealth(health);
        if (health.model_status === 'ready' || health.model_status === 'error') {
          this.stopHealthPolling();
          this.pollTimer = setInterval(async () => {
            if (this.isShuttingDown) return;
            const periodic = await this.fetchHealth(1500);
            if (periodic) {
              this.applyHealth(periodic);
            } else if (!this.child) {
              this.status = {
                ...this.status,
                state: 'error',
                backendStatus: 'unreachable',
                error: 'Local backend became unreachable on 127.0.0.1:' + BACKEND_PORT,
              };
              this.emit();
            }
          }, 5000);
        }
      }
    }, 650);
  }

  private stopHealthPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async start(): Promise<BackendStatusPayload> {
    if (this.startPromise) {
      return this.startPromise;
    }
    this.startPromise = this._startInternal().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async _startInternal(): Promise<BackendStatusPayload> {
    this.isShuttingDown = false;
    this.status = {
      ...this.status,
      state: 'starting',
      backendStatus: 'starting',
      error: null,
    };
    this.emit();

    // Prevent duplicate backend processes if already running locally
    const existing = await this.fetchHealth(1000);
    if (existing) {
      this.appendLog('Detected existing local IndoLecture backend on ' + this.status.url);
      this.status.managedByApp = false;
      this.status.pid = null;
      this.applyHealth(existing);
      this.startHealthPolling();
      return this.getStatus();
    }

    const backendDir = this.resolveBackendDir();
    if (!existsSync(backendDir)) {
      this.status = {
        ...this.status,
        state: 'error',
        backendStatus: 'error',
        error: `Backend directory not found at ${backendDir}`,
      };
      this.emit();
      return this.getStatus();
    }

    const launch = this.resolveLaunchCommand(backendDir);
    this.appendLog(`Launching backend: ${launch.command} ${launch.args.join(' ')}`);

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONUNBUFFERED: '1',
      INDOLECTURE_HOST: BACKEND_HOST,
      INDOLECTURE_PORT: String(BACKEND_PORT),
    };

    const setupHint = IS_WINDOWS
      ? 'Run backend\\scripts\\setup_windows.ps1 to create the Windows Python virtual environment.'
      : 'Run backend/scripts/setup_macos.sh to create the macOS Python virtual environment.';

    try {
      const child = spawn(launch.command, launch.args, {
        cwd: launch.cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      this.child = child;
      this.status.managedByApp = true;
      this.status.pid = child.pid ?? null;
      this.emit();

      child.stdout?.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString('utf-8').split(/\r?\n/)) {
          this.appendLog(line);
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString('utf-8').split(/\r?\n/)) {
          this.appendLog(line);
        }
      });

      child.on('error', (err) => {
        this.appendLog(`Process spawn error: ${err.message}`);
        this.child = null;
        this.stopHealthPolling();
        this.status = {
          ...this.status,
          state: 'error',
          backendStatus: 'error',
          pid: null,
          error: `Failed to start Python backend (${err.message}). ${setupHint}`,
        };
        this.emit();
      });

      child.on('exit', (code, signal) => {
        this.appendLog(`Backend exited (code=${code}, signal=${signal})`);
        this.child = null;
        this.stopHealthPolling();
        if (!this.isShuttingDown) {
          const tail = this.logs.slice(-5).join(' | ');
          this.status = {
            ...this.status,
            state: 'error',
            backendStatus: 'crashed',
            pid: null,
            error: `Backend process exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'none'}). ${tail}`,
          };
          this.emit();
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.status = {
        ...this.status,
        state: 'error',
        backendStatus: 'error',
        error: `Failed to launch backend: ${msg}. ${setupHint}`,
      };
      this.emit();
      return this.getStatus();
    }

    // Wait up to 25s (allows slower Windows CPU antivirus cold-import) for /health
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline && this.child !== null && !this.isShuttingDown) {
      const health = await this.fetchHealth(1000);
      if (health) {
        this.applyHealth(health);
        this.startHealthPolling();
        return this.getStatus();
      }
      await new Promise((r) => setTimeout(r, 350));
    }

    if (this.status.state === 'starting') {
      const tail = this.logs.slice(-4).join(' | ');
      this.status = {
        ...this.status,
        state: 'error',
        backendStatus: 'timeout',
        error: `Timed out waiting for local backend on ${this.status.url}. ${tail}`,
      };
      this.emit();
    }

    return this.getStatus();
  }

  async restart(): Promise<BackendStatusPayload> {
    await this.stop();
    this.logs = [];
    return this.start();
  }

  async stop(): Promise<void> {
    this.isShuttingDown = true;
    this.stopHealthPolling();

    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null || child.killed) {
      this.status = { ...this.status, state: 'stopped', backendStatus: 'stopped', pid: null };
      this.emit();
      return;
    }

    await new Promise<void>((resolveStop) => {
      const pid = child.pid;
      const forceKillTimer = setTimeout(() => {
        try {
          if (IS_WINDOWS && pid) {
            spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
              windowsHide: true,
              stdio: 'ignore',
            });
          } else {
            child.kill('SIGKILL');
          }
        } catch {
          // Process already terminated
        }
        resolveStop();
      }, IS_WINDOWS ? 2500 : 5000);

      child.once('exit', () => {
        clearTimeout(forceKillTimer);
        resolveStop();
      });

      try {
        if (IS_WINDOWS && pid) {
          // Terminate child process tree reliably on Windows without leaving orphan uvicorn workers
          child.kill();
          spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
          });
        } else {
          child.kill('SIGTERM');
        }
      } catch {
        clearTimeout(forceKillTimer);
        resolveStop();
      }
    });

    this.status = { ...this.status, state: 'stopped', backendStatus: 'stopped', pid: null };
    this.emit();
  }
}
