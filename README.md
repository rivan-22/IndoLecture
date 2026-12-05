# IndoLecture Caption

A local, offline-first desktop application for near-real-time Indonesian lecture speech-to-text captioning, built for **macOS (Apple Silicon)** and **Windows (x64)** to assist deaf and hard-of-hearing university students during lectures.

Powered by a locally hosted fine-tuned **Whisper Small (Indonesian)** model with automatic hardware selection (**NVIDIA CUDA → Apple MPS → CPU fallback**), a formal monochrome white-and-black academic UI, local SQLite transcript history, and a separate transparent, always-on-top, click-through subtitle overlay suitable for lecture presentations.

---

## Architecture

```text
+-------------------------------------------------------------------+
|         Electron Desktop Application (macOS ARM64 / Win x64)      |
|  +---------------------------+   +-----------------------------+  |
|  | Main Dashboard / Live UI  |   | Transparent Subtitle Overlay|  |
|  | React + TS + Tailwind     |<=>| Frameless, Always-on-Top,   |  |
|  | Zustand + AudioWorklet    |IPC| Light/Dark, Click-Through   |  |
|  +------------+--------------+   +-----------------------------+  |
|               | Binary 16 kHz mono PCM16 + JSON control           |
|               | ws://127.0.0.1:8765/ws/transcription              |
|               | REST http://127.0.0.1:8765 (/health, /api/*)      |
+---------------+---------------------------------------------------+
                v
+-------------------------------------------------------------------+
|          Local Python FastAPI Backend (127.0.0.1:8765)            |
|  - WebSocket Connection Manager (app/websocket/connection.py)     |
|  - PCM16 Decoder + SciPy Polyphase Resampler + RMS VAD            |
|  - Rolling Overlapping Audio Buffer (app/audio/buffer.py)         |
|  - LocalAgreement Stabilization & Overlap Deduplication           |
|  - Fine-Tuned Whisper Small Loader & Worker Thread Predictor      |
|    (CUDA -> Apple MPS -> CPU fallback, local_files_only=True)     |
|  - SQLite Local History Database (backend/data/indolecture.db)    |
+-------------------------------------------------------------------+
```

> **Note on Streaming:** Whisper is an encoder-decoder ASR model, not a native streaming ASR architecture. IndoLecture Caption implements near-real-time captioning using a configurable rolling overlapping audio window, energy-based silence detection, and LocalAgreement-inspired prefix stabilization (`partial` vs `final` captions) to avoid repeating sentences.

---

## Technology Stack

- **Desktop Frontend (`desktop/`)**: Electron 34, React 18, TypeScript, Vite, Tailwind CSS, Zustand, Lucide React, Web Audio `AudioWorklet` (anti-aliased 25-tap FIR resampling to 16 kHz mono PCM16).
- **Design System (`desktop/src/styles/tokens.css`)**: Minimal formal monochrome palette (`#FFFFFF` background, `#111111` primary text, `#F5F5F5` secondary surfaces, `#DDDDDD` borders, `#171717` primary controls) with consistent typography across macOS and Windows.
- **Local Backend (`backend/`)**: Python 3.11, FastAPI, Uvicorn, WebSockets, PyTorch (CUDA / Apple MPS / CPU), Hugging Face Transformers (`>=5.0`), NumPy, SciPy, SoundFile, SQLite.
- **Local AI Model (`model/whisper-small-id/`)**: Fine-tuned Whisper Small Indonesian (`language="indonesian"`, `task="transcribe"`, strictly `local_files_only=True`).

---

## Directory Structure

```text
IndoLecture/
├── .github/workflows/
│   └── build.yml                       # Separate macOS ARM64 & Windows x64 CI/build workflows
├── model/
│   └── whisper-small-id/               # Fine-tuned local Whisper Small model (excluded from git)
├── backend/
│   ├── app/
│   │   ├── main.py                     # FastAPI server, lifespan, REST endpoints, WS mount
│   │   ├── config.py                   # Localhost config, model auto-detection, buffer bounds
│   │   ├── audio/                      # PCM16 decoder, SciPy polyphase resampler, rolling buffer
│   │   ├── inference/                  # CUDA->MPS->CPU local model loader & worker predictor
│   │   ├── services/                   # LocalAgreement stabilization & overlap deduplication
│   │   ├── websocket/                  # WebSocket /ws/transcription protocol handler
│   │   └── database/                   # SQLite session & segment persistence
│   ├── packaging/
│   │   ├── run_server.py               # PyInstaller server entrypoint
│   │   └── indolecture_backend.spec    # Native per-OS PyInstaller spec (macOS ARM64 / Win x64)
│   ├── scripts/
│   │   ├── setup_macos.sh              # macOS Python 3.11 venv setup (preserves MPS)
│   │   ├── setup_windows.ps1           # Windows setup (auto NVIDIA CUDA detection + CPU fallback)
│   │   ├── validate_model.py           # Local model & device validation script
│   │   └── benchmark.py                # Latency, RTF, RSS memory & CPU benchmark
│   ├── tests/                          # Automated pytest unit & integration tests
│   └── requirements.txt
├── desktop/
│   ├── electron/
│   │   ├── main.ts                     # Cross-platform Electron main, permissions, global shortcut
│   │   ├── preload.ts                  # Context-isolated IPC bridge
│   │   ├── backendManager.ts           # Cross-platform backend launcher, health poll, teardown
│   │   ├── overlayWindow.ts            # Transparent always-on-top click-through overlay window
│   │   └── types.ts
│   ├── public/pcm-worklet.js           # Anti-aliased 16 kHz mono PCM16 AudioWorklet
│   ├── src/
│   │   ├── styles/tokens.css           # Centralized monochrome design tokens
│   │   ├── audio/                      # Extensible AudioInputSource + MicrophoneAudioSource
│   │   ├── components/                 # Sidebar, StatusBadge, AudioMeter, SaveTranscriptModal
│   │   ├── pages/                      # Dashboard, LiveTranscription, History, Settings, Overlay
│   │   ├── services/                   # REST API + reconnecting WebSocket client
│   │   └── store/                      # Zustand store & persisted preferences
│   ├── electron-builder.yml            # macOS ARM64 (DMG/ZIP) & Windows x64 (NSIS/Portable EXE)
│   └── package.json
├── README.md
└── WINDOWS_TESTING.md                  # Full Windows setup, testing checklist & limitations
```

---

## Placing the Local Model Folder (macOS & Windows)

The ~922 MB fine-tuned model is intentionally excluded from GitHub (`.gitignore`) and from application installers. Place the same model directory on either macOS or Windows at:

- `model/whisper-small-id/` (default workspace location), **or**
- `models/whisper-small-id/`

Or point to any folder with an environment variable:

```bash
# macOS
export INDOLECTURE_MODEL_PATH="/path/to/whisper-small-id"
```
```powershell
# Windows PowerShell
$env:INDOLECTURE_MODEL_PATH = "C:\path\to\whisper-small-id"
```

Required files inside the directory: `model.safetensors`, `config.json`, `generation_config.json`, `tokenizer.json`, `tokenizer_config.json`, `preprocessor_config.json`, `processor_config.json`.

---

## Setup & Development Commands

### macOS (Apple Silicon ARM64)

**1. Backend setup (preserves Apple MPS):**
```bash
./backend/scripts/setup_macos.sh
```

**2. Desktop setup & run (auto-manages local Python backend):**
```bash
cd desktop
npm install
npm run dev
```

**Optional — run backend standalone on macOS:**
```bash
cd backend
./.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8765
```

---

### Windows (x64 — Automatic NVIDIA CUDA Detection + CPU Fallback)

> See [WINDOWS_TESTING.md](WINDOWS_TESTING.md) for the complete Windows installation and testing checklist.

**1. Backend setup (PowerShell from repository root):**
```powershell
# Automatic NVIDIA GPU detection via nvidia-smi with automatic CPU fallback
powershell -ExecutionPolicy Bypass -File .\backend\scripts\setup_windows.ps1

# Or force CPU-only PyTorch directly:
powershell -ExecutionPolicy Bypass -File .\backend\scripts\setup_windows.ps1 -CpuOnly
```

Do **not** copy a macOS `backend/.venv` folder to Windows. Always create the Windows virtual environment natively with `setup_windows.ps1`.

**2. Desktop setup & run (auto-manages local Python backend):**
```powershell
cd desktop
npm install
npm run dev
```

**Optional — run backend standalone on Windows:**
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8765
```

---

## Subtitle Overlay & Keyboard Shortcuts

- **Default Appearance:** Translucent white background (`#FFFFFF`) with black text (`#111111`).
- **One-Click Dark Mode:** Toggle between **Light** and **Dark** (`#111111` background, `#FFFFFF` text) directly from the Dashboard or Settings; preference persists across restarts.
- **Click-Through Toggle Shortcut:**
  - **macOS:** `Cmd+Shift+T` (`⌘⇧T`)
  - **Windows:** `Ctrl+Shift+T`
- When click-through is **Off**, drag the caption box to move it (including across monitors) and drag edges to resize. When **On**, mouse clicks pass straight through to presentation slides beneath.

---

## Testing & Measured Performance

### Run Automated Tests

```bash
# macOS (full suite including real local model tests)
cd backend && ./.venv/bin/pytest -v

# Platform-independent CI subset (without 922 MB model weights)
cd backend && ./.venv/bin/pytest -v -m "not requires_model"

# Desktop typecheck & production build (macOS or Windows)
cd desktop && npm run build
```

### Measured Performance on macOS Apple Silicon M2 (macOS 26.5.1, 16 GB RAM)

Measured locally via `backend/scripts/benchmark.py` on `backend/tests/fixtures/sample_id.wav` (`8.87s` Indonesian speech, `PyTorch 2.15.0`, `Transformers 5.25.0`):

| Metric | Measured Value (Apple MPS) | CPU Comparison (M2) |
|---|---|---|
| Model load & warmup | `1.21s` – `2.64s` | `0.37s` load + `1.41s` first call |
| Steady-state inference (`8.87s` audio) | `0.67s` – `0.69s` (`RTF 0.075–0.078`) | `1.39s` (`RTF 0.157`) |
| Time from audio start to first caption | `1.70s` | — |
| Average incremental update latency | `0.58s` | — |
| Backend RSS memory (loaded → streaming) | `612.9 MB` → `626.5 MB` | — |
| Average backend CPU during MPS stream | `9.3%` | — |

> **Unverified on physical Windows hardware:** Windows runtime latency (CPU and CUDA), Windows microphone permission prompts, PowerPoint exclusive fullscreen stacking on Windows, and NSIS `.exe` installation have not been executed on a physical Windows machine yet. Follow [WINDOWS_TESTING.md](WINDOWS_TESTING.md) to verify and benchmark on Windows.

---

## Troubleshooting Microphone Permissions

- **macOS:** Open **System Settings → Privacy & Security → Microphone**. In dev mode (`npm run dev`), macOS attributes mic access to the launching host app (Terminal, iTerm, VS Code, or Electron). Enable it and restart the app. Packaged `.app` builds declare `NSMicrophoneUsageDescription`.
- **Windows:** Open **Settings → Privacy & security → Microphone** and ensure both **Microphone access** and **Let desktop apps access your microphone** are **On**.

---

## Building Installers & CI

### macOS ARM64 (`.dmg` + `.zip`) — run on macOS
```bash
cd desktop
npm run package:mac
```

### Windows x64 (NSIS `.exe` installer + Portable `.exe`) — run on Windows
```powershell
cd desktop
npm run package:win
```

### Optional Standalone Python Backend (PyInstaller)
> **Important:** A PyInstaller binary **must** be built natively on the target OS. Never copy a macOS binary to Windows or a Windows `.exe` to macOS.

```bash
# Run inside the target OS's backend/.venv:
cd backend
pip install pyinstaller
pyinstaller packaging/indolecture_backend.spec
```

### GitHub Actions Automation
[`.github/workflows/build.yml`](.github/workflows/build.yml) runs on separate `macos-latest` and `windows-latest` runners:
- Python 3.11 backend test suite (`pytest -v -m "not requires_model"`) on macOS and Windows
- TypeScript typechecking (`npm run typecheck`) and Vite/Electron builds
- macOS ARM64 (`.dmg`/`.zip`) and Windows x64 (`.exe`) packaging artifacts

---

## Known Limitations

- **Near-real-time rolling window, not native streaming:** Whisper processes rolling windows (`12s` default), so provisional words may adjust briefly before locking to confirmed captions (~1–2s behind speech).
- **Microphone input only:** System audio capture (Zoom/YouTube loopback) is not implemented yet, though `desktop/src/audio/AudioInputSource.ts` provides a clean abstraction for adding it later.
- **Windows fullscreen PowerPoint stacking:** Exclusive fullscreen Office/DirectX slides on Windows may render above non-UIAccess always-on-top windows; PowerPoint's windowed slide show mode (*Browsed by an individual*) is recommended if captions are covered.
- **Physical Windows runtime verification pending:** Windows setup scripts, overlay adaptations, and NSIS/portable packaging have been statically checked and wired into CI, but require testing on a physical Windows laptop per [WINDOWS_TESTING.md](WINDOWS_TESTING.md).
- **External model distribution:** The ~922 MB fine-tuned model folder must be placed locally on each computer (`model/whisper-small-id/` or `INDOLECTURE_MODEL_PATH`).
