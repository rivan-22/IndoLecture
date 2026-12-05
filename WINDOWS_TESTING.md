# IndoLecture Caption — Windows Testing Guide & Checklist

This guide provides step-by-step instructions to install, run, and test **IndoLecture Caption** on a **Windows 10 / Windows 11 (x64)** laptop.

> **Verification Status Notice:** This project was developed and runtime-tested on **macOS Apple Silicon (ARM64)**. No physical Windows host was available during development. Cross-platform Python/Electron code has been statically audited, unit-tested for CUDA/MPS/CPU selection logic, and configured with a `windows-latest` GitHub Actions build runner, **but physical runtime verification on a real Windows laptop is still required** for every checklist item in Sections 7–11 below.

---

## 1. Hardware Requirements

- **OS:** Windows 10 (64-bit, 21H2+) or Windows 11 (64-bit)
- **Architecture:** x64 (`AMD64`)
- **RAM:** 8 GB minimum, **16 GB recommended** (Whisper Small + Electron uses ~1–1.5 GB total RAM)
- **Disk Space:** ~5 GB free (Python venv + PyTorch + Node/Electron + ~922 MB model folder)
- **GPU (Optional):**
  - **Without NVIDIA GPU (Intel/AMD integrated graphics):** Supported automatically via CPU-only PyTorch fallback.
  - **With NVIDIA GPU:** Supported automatically when `nvidia-smi` and a compatible NVIDIA CUDA driver are present. If CUDA verification fails for any reason, setup falls back to CPU automatically.
- **Audio:** Built-in laptop microphone or USB/headset microphone.

---

## 2. Python Installation

1. Download **Python 3.11 (64-bit Windows installer)** from https://www.python.org/downloads/windows/.
2. During installation, **check "Add python.exe to PATH"** and keep the `py` launcher enabled.
3. Open a **new PowerShell** window and verify:
   ```powershell
   py -3.11 --version
   ```
   Expected output: `Python 3.11.x`.

> Do **not** copy a `backend/.venv` folder from macOS onto Windows. Windows requires its own native virtual environment.

---

## 3. Node.js Installation

1. Download **Node.js 22 LTS (Windows x64 `.msi`)** from https://nodejs.org/.
2. Open a **new PowerShell** window and verify:
   ```powershell
   node --version
   npm --version
   ```
   Expected output: `v20.x` or `v22.x` and `npm 10.x+`.

---

## 4. Model Placement

The fine-tuned Whisper Small Indonesian model (`~922 MB`) is **not uploaded to GitHub**. Transfer the `whisper-small-id` folder separately (USB drive, Google Drive, AirDrop/local share, etc.) and place it inside the cloned repository at:

```text
IndoLecture\model\whisper-small-id\
```

(The backend also automatically detects `IndoLecture\models\whisper-small-id\` or a custom directory set via the `INDOLECTURE_MODEL_PATH` environment variable.)

Verify these 7 required files exist inside `model\whisper-small-id\`:
- `model.safetensors` (~922 MB)
- `config.json`
- `generation_config.json`
- `tokenizer.json`
- `tokenizer_config.json`
- `preprocessor_config.json`
- `processor_config.json`

Do **not** rename, overwrite, or replace these files with a generic Whisper model.

---

## 5. Backend Setup

Open **PowerShell** inside the `IndoLecture` repository root and run:

### Option A — Automatic GPU Detection (Recommended)

```powershell
powershell -ExecutionPolicy Bypass -File .\backend\scripts\setup_windows.ps1
```

What this script does automatically:
1. Checks Python 3.11 availability (`py -3.11` / `python`).
2. Creates a clean Windows virtual environment at `backend\.venv`.
3. Runs `nvidia-smi` to detect an NVIDIA GPU:
   - If detected, installs a CUDA-enabled PyTorch wheel and tests `torch.cuda.is_available()`.
   - If installation fails or the NVIDIA driver is incompatible (`torch.cuda.is_available() == False`), automatically falls back to CPU-only PyTorch.
   - If no NVIDIA GPU is found, installs CPU-only PyTorch directly.
4. Installs all remaining packages from `backend\requirements.txt`.
5. Prints Python, PyTorch, Transformers, and active device (`CUDA` or `CPU`).
6. Verifies `model\whisper-small-id\` and runs `backend\scripts\validate_model.py`.

### Option B — Manual CPU-Only Mode

If you want to skip GPU detection and force CPU-only PyTorch directly:

```powershell
powershell -ExecutionPolicy Bypass -File .\backend\scripts\setup_windows.ps1 -CpuOnly
```

### Verify Backend Tests on Windows

```powershell
cd backend
.\.venv\Scripts\pytest.exe -v
cd ..
```

Check that all 13 tests pass (including `test_local_model_loader_mps_and_fallback` and `test_websocket_real_indonesian_transcription_and_rest_api`).

---

## 6. Application Startup

Install desktop dependencies and start IndoLecture Caption:

```powershell
cd desktop
npm install
npm run dev
```

Verify on startup:
- [ ] Main window opens cleanly with white (`#FFFFFF`) background and black (`#111111`) typography.
- [ ] No black `cmd.exe` console window flashes when Electron launches the Python backend (`windowsHide: true`).
- [ ] **Dashboard → System Status** shows:
  - Backend: `Running` (`127.0.0.1:8765 · WS connected`)
  - Model: `Loading...` → `Ready` (`whisper-small-id`)
  - Inference Device: `NVIDIA CUDA` (with GPU name) **or** `CPU`
- [ ] Close the app (`Alt+F4` or window close button), then verify no orphaned `python.exe` / `uvicorn` process remains listening on port `8765`:
  ```powershell
  netstat -ano | findstr :8765
  ```
  (Expected: no `LISTENING` entry on `127.0.0.1:8765`.)

### Optional: Running Backend Separately on Windows

```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8765
```

If already running, starting `npm run dev` in `desktop` will detect and reuse the existing local backend instead of launching a duplicate.

---

## 7. Microphone Permission Testing *(Requires Physical Windows Laptop)*

1. Open **Windows Settings → Privacy & security → Microphone**.
2. Confirm both **Microphone access** and **Let desktop apps access your microphone** are **On**.
3. In IndoLecture Caption **Dashboard**, check **Microphone** status. Click **Request Access** if prompted.
4. Go to **Settings → Microphone**, click **Refresh Devices**, and verify your Windows microphone appears by name.
5. Verify error handling: temporarily toggle Windows microphone access **Off**, click **Start Lecture**, and confirm a clear error banner appears instead of a silent failure. Re-enable microphone access afterward.

---

## 8. Live Indonesian Transcription Testing *(Requires Physical Windows Laptop)*

1. Click **Start Lecture** on the Dashboard (switches to **Live Transcription**).
2. Confirm the monochrome **audio level meter** responds as you speak.
3. Speak clear Indonesian sentences (e.g., *"Selamat pagi semuanya. Hari ini kita membahas kecerdasan buatan dan pembelajaran mesin."*).
4. Verify:
   - [ ] Provisional text appears in muted italic (`#666666`) with a subtle left rule.
   - [ ] Stable text promotes to crisp black (`#111111`) confirmed segments with timestamps.
   - [ ] Pausing for ~1.2s commits the remaining phrase without duplicating prior sentences.
   - [ ] Clicking **Stop Lecture** stops audio capture and flushes the final spoken words.
   - [ ] Clicking **Save** saves the session to local SQLite and displays it in the **History** table.
   - [ ] **History** supports **View**, **Export (.txt)**, and **Delete**.

---

## 9. Subtitle Overlay Testing *(Requires Physical Windows Laptop)*

1. Click **Open Overlay** from Dashboard or Live Transcription.
2. Verify default appearance:
   - [ ] Transparent frameless window with translucent **white (`#FFFFFF`)** background and **black (`#111111`)** text.
   - [ ] Displays only the configured latest lines (default `3`).
   - [ ] Live captions mirror the Live Transcription view automatically.
3. Test **One-Click Dark Mode** from Dashboard (`Overlay: Light` → `Overlay: Dark`) and **Settings → Subtitle Overlay**:
   - [ ] Switches to translucent dark (`#111111`) background with crisp white (`#FFFFFF`) text.
   - [ ] Restart the application and confirm the selected overlay theme persists.
4. Test positioning & sizing:
   - [ ] Drag the caption box around the screen (including onto a second monitor if available).
   - [ ] Drag window edges to resize.
   - [ ] Adjust Font Size, Background Opacity, Max Lines, and Top/Bottom position presets in **Settings**.
5. Test with **Microsoft PowerPoint on Windows**:
   - [ ] Test over PowerPoint in standard editing view and in **Slide Show → Set Up Slide Show → Browsed by an individual (window)** (recommended for guaranteed overlay visibility).
   - [ ] Test over standard PowerPoint Full Screen (`F5`) and record whether the overlay stays visible on your specific Windows 10/11 + Office build (see Section 12).

---

## 10. Click-Through Testing *(Requires Physical Windows Laptop)*

1. With the Subtitle Overlay open, press **`Ctrl+Shift+T`** (or click **Click-Through** on the Dashboard).
2. Verify:
   - [ ] Drag hint text disappears and the overlay border becomes minimal.
   - [ ] Mouse clicks directly on the subtitle area pass through to PowerPoint or apps underneath without stealing window focus.
3. Press **`Ctrl+Shift+T`** again:
   - [ ] Click-through turns **Off**, restoring dragging and resizing.

---

## 11. Performance Testing *(Requires Physical Windows Laptop)*

Measure real inference latency, memory, and CPU usage on the target Windows laptop using the included Indonesian speech sample:

```powershell
cd backend
.\.venv\Scripts\python.exe scripts\benchmark.py tests\fixtures\sample_id.wav
```

Record the actual JSON output (`device`, `model_load_and_warmup_s`, `direct_inference_mean_s`, `direct_rtf`, `time_to_first_caption_s`, `avg_update_inference_latency_s`, `rss_after_stream_mb`, `process_cpu_percent`).

- **If running on CPU (no NVIDIA GPU):** Inference will be slower than Apple MPS or NVIDIA CUDA. If `avg_update_inference_latency_s` exceeds `1.5s`, increase **Settings → Audio Buffering → Update Interval** to `1.8s–2.4s` and keep **Rolling Buffer Window** at `8–10s` for smooth, non-lagging captions.

---

## 12. Known Windows Limitations & Unverified Items

- **Unverified on physical Windows hardware yet:** Microphone capture latency, Windows DWM transparency rendering, PowerPoint exclusive fullscreen stacking, Windows Task Manager memory/CPU measurements, and NSIS `.exe` installation have **not** been tested on a physical Windows machine yet and must be checked using Sections 6–11 above.
- **PowerPoint exclusive fullscreen (`F5`) on Windows:** Unlike macOS Spaces (`visibleOnAllWorkspaces`), Windows exclusive fullscreen / DirectX presentation windows can occasionally render above standard `alwaysOnTop('screen-saver')` Electron windows depending on GPU driver and Office version. If PowerPoint covers the overlay in `F5` mode, use PowerPoint's **Slide Show → Set Up Slide Show → Browsed by an individual (window)** (maximized) or Presenter View on a secondary display.
- **CPU-only laptops:** Whisper Small on older dual/quad-core CPUs without AVX2/CUDA may have 2–4 second caption update latency; tune Update Interval in Settings accordingly.
- **No system audio capture:** Captures microphone input only (same as macOS MVP).
- **Native PyInstaller builds:** If building a standalone backend `.exe`, PyInstaller must be run natively on Windows (`backend\packaging\indolecture_backend.spec`). Never copy a macOS PyInstaller binary to Windows.
