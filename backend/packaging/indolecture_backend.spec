# -*- mode: python ; coding: utf-8 -*-
"""
Cross-platform PyInstaller specification for IndoLecture Caption Python backend.

IMPORTANT:
  A PyInstaller binary MUST be built natively on the target operating system:
  - Build macOS ARM64 binary on macOS Apple Silicon (inside macOS backend/.venv)
  - Build Windows x64 binary on Windows x64 (inside Windows backend\.venv)
  Never copy a macOS executable to Windows or vice versa.

Build command (from backend/ inside the active platform virtual environment):
    pip install pyinstaller
    pyinstaller packaging/indolecture_backend.spec

Note: The ~922 MB fine-tuned Whisper model (`model/whisper-small-id/`) is intentionally
NOT bundled inside this binary. Keep the model folder external or set INDOLECTURE_MODEL_PATH.
"""

import sys
from PyInstaller.utils.hooks import collect_submodules

IS_MAC = sys.platform == "darwin"

hiddenimports = (
    collect_submodules("uvicorn")
    + collect_submodules("fastapi")
    + collect_submodules("starlette")
    + collect_submodules("websockets")
    + collect_submodules("transformers")
    + collect_submodules("tokenizers")
    + collect_submodules("safetensors")
    + collect_submodules("scipy")
    + ["soundfile"]
)

excludes = ["gradio", "matplotlib", "tkinter"]
if IS_MAC:
    excludes.append("torch.cuda")

a = Analysis(
    ["run_server.py"],
    pathex=[".."],
    binaries=[],
    datas=[],
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="indolecture-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    target_arch="arm64" if IS_MAC else None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="indolecture-backend",
)
