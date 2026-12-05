#!/usr/bin/env bash
# Setup script for IndoLecture Caption Python backend on macOS (Apple Silicon ARM64).
# Preserves working Apple MPS PyTorch configuration and validates the local fine-tuned model.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${BACKEND_DIR}/.." && pwd)"
VENV_DIR="${BACKEND_DIR}/.venv"

echo "=== IndoLecture Caption — macOS Backend Setup ==="
echo "Repository root: ${REPO_ROOT}"

# Locate Python 3.11 (preferred) or fall back to python3
PYTHON_BIN=""
if command -v python3.11 >/dev/null 2>&1; then
  PYTHON_BIN="$(command -v python3.11)"
elif [ -x "${HOME}/.pyenv/versions/3.11.9/bin/python" ]; then
  PYTHON_BIN="${HOME}/.pyenv/versions/3.11.9/bin/python"
elif command -v python3 >/dev/null 2>&1; then
  PYTHON_BIN="$(command -v python3)"
else
  echo "[ERROR] Python 3.11+ was not found. Install Python 3.11 (e.g., via pyenv or Homebrew) and retry."
  exit 1
fi

echo "[OK] Using Python: ${PYTHON_BIN} ($("${PYTHON_BIN}" --version))"

if [ ! -d "${VENV_DIR}" ]; then
  echo "[INFO] Creating virtual environment at ${VENV_DIR}..."
  "${PYTHON_BIN}" -m venv "${VENV_DIR}"
else
  echo "[INFO] Reusing existing virtual environment at ${VENV_DIR}."
fi

VENV_PYTHON="${VENV_DIR}/bin/python"

echo "[INFO] Upgrading pip and installing dependencies from backend/requirements.txt..."
"${VENV_PYTHON}" -m pip install --upgrade pip
"${VENV_PYTHON}" -m pip install -r "${BACKEND_DIR}/requirements.txt"

echo "[INFO] Verifying PyTorch & Apple MPS availability..."
"${VENV_PYTHON}" -c "
import torch, transformers
mps_backend = getattr(torch.backends, 'mps', None)
mps_ok = bool(mps_backend is not None and mps_backend.is_available())
print(f'PyTorch {torch.__version__} | Transformers {transformers.__version__} | MPS available: {mps_ok}')
"

echo "[INFO] Checking local fine-tuned Whisper model directory..."
MODEL_DIR=""
if [ -n "${INDOLECTURE_MODEL_PATH:-}" ] && [ -d "${INDOLECTURE_MODEL_PATH}" ]; then
  MODEL_DIR="${INDOLECTURE_MODEL_PATH}"
elif [ -d "${REPO_ROOT}/model/whisper-small-id" ]; then
  MODEL_DIR="${REPO_ROOT}/model/whisper-small-id"
elif [ -d "${REPO_ROOT}/models/whisper-small-id" ]; then
  MODEL_DIR="${REPO_ROOT}/models/whisper-small-id"
fi

if [ -n "${MODEL_DIR}" ]; then
  echo "[OK] Found local model directory: ${MODEL_DIR}"
  "${VENV_PYTHON}" "${BACKEND_DIR}/scripts/validate_model.py"
else
  echo "[WARN] Local fine-tuned model folder not found yet."
  echo "       Place your model in: ${REPO_ROOT}/model/whisper-small-id/"
  echo "       (or set INDOLECTURE_MODEL_PATH)."
fi

echo "=== macOS backend setup complete ==="
