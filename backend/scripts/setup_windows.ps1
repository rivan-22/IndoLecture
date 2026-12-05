<#
.SYNOPSIS
    Sets up the IndoLecture Caption Python 3.11 virtual environment on Windows (x64).

.DESCRIPTION
    1. Verifies Python 3.11 availability.
    2. Creates a fresh Windows-native virtual environment in backend\.venv.
    3. Automatically detects an NVIDIA GPU via nvidia-smi (unless -CpuOnly is specified):
       - Attempts a CUDA-enabled PyTorch install and verifies torch.cuda.is_available().
       - Automatically falls back to CPU-only PyTorch if CUDA install or driver verification fails.
       - Installs CPU-only PyTorch directly when no NVIDIA GPU is detected.
    4. Installs all remaining backend dependencies.
    5. Verifies PyTorch, reports CUDA/CPU status, and checks the local fine-tuned model folder.

.PARAMETER CpuOnly
    Force CPU-only PyTorch installation even if an NVIDIA GPU is present.

.PARAMETER SkipValidation
    Skip running validate_model.py at the end of setup.

.EXAMPLE
    .\backend\scripts\setup_windows.ps1

.EXAMPLE
    .\backend\scripts\setup_windows.ps1 -CpuOnly
#>

[CmdletBinding()]
param(
    [switch]$CpuOnly,
    [switch]$SkipValidation
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BackendDir = Split-Path -Parent $ScriptDir
$RepoRoot = Split-Path -Parent $BackendDir
$VenvDir = Join-Path $BackendDir ".venv"
$VenvPython = Join-Path $VenvDir "Scripts\python.exe"
$RequirementsPath = Join-Path $BackendDir "requirements.txt"

Write-Host "=== IndoLecture Caption — Windows Backend Setup ===" -ForegroundColor White
Write-Host "Repository root: $RepoRoot"

# 1. Check Python 3.11 availability
$PythonCmd = $null
$PythonArgs = @()

if (Get-Command "py" -ErrorAction SilentlyContinue) {
    & py -3.11 --version *> $null
    if ($LASTEXITCODE -eq 0) {
        $PythonCmd = "py"
        $PythonArgs = @("-3.11")
    }
}

if (-not $PythonCmd -and (Get-Command "python" -ErrorAction SilentlyContinue)) {
    $verOut = (& python --version 2>&1) -join " "
    if ($LASTEXITCODE -eq 0 -and $verOut -match "Python 3\.(11|12|10)") {
        $PythonCmd = "python"
        $PythonArgs = @()
    }
}

if (-not $PythonCmd) {
    Write-Host "[ERROR] Python 3.11 (64-bit) was not found." -ForegroundColor Red
    Write-Host "Install Python 3.11 x64 from https://www.python.org/downloads/windows/ (check 'Add python.exe to PATH') and re-run this script."
    exit 1
}

$DetectedVersion = (& $PythonCmd @PythonArgs --version 2>&1) -join " "
Write-Host "[OK] Found $DetectedVersion ($PythonCmd $($PythonArgs -join ' '))" -ForegroundColor Green

# 2. Create fresh Windows .venv (never copy macOS .venv)
if (Test-Path (Join-Path $VenvDir "bin\python")) {
    Write-Host "[ERROR] Detected a macOS/Linux virtual environment inside backend\.venv." -ForegroundColor Red
    Write-Host "Delete backend\.venv first and re-run this script so a Windows-native virtual environment can be created."
    exit 1
}

if (-not (Test-Path $VenvPython)) {
    Write-Host "[INFO] Creating Windows virtual environment at $VenvDir..."
    & $PythonCmd @PythonArgs -m venv $VenvDir
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $VenvPython)) {
        Write-Host "[ERROR] Failed to create virtual environment." -ForegroundColor Red
        exit 1
    }
} else {
    Write-Host "[INFO] Reusing existing Windows virtual environment at $VenvDir."
}

Write-Host "[INFO] Upgrading pip..."
& $VenvPython -m pip install --upgrade pip
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Failed to upgrade pip." -ForegroundColor Red
    exit 1
}

function Install-CpuTorch {
    Write-Host "[INFO] Installing CPU-only PyTorch..."
    & $VenvPython -m pip install --upgrade --force-reinstall torch --index-url https://download.pytorch.org/whl/cpu
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[WARN] PyTorch CPU index failed; attempting standard PyPI torch install..." -ForegroundColor Yellow
        & $VenvPython -m pip install --upgrade torch
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to install PyTorch."
        }
    }
}

# 3. Detect NVIDIA GPU and install PyTorch with guaranteed CPU fallback
$HasNvidiaGpu = $false
if (-not $CpuOnly) {
    if (Get-Command "nvidia-smi" -ErrorAction SilentlyContinue) {
        $gpuInfo = (& nvidia-smi --query-gpu=name,driver_version --format=csv,noheader 2>&1) -join "; "
        if ($LASTEXITCODE -eq 0) {
            $HasNvidiaGpu = $true
            Write-Host "[OK] NVIDIA GPU detected: $gpuInfo" -ForegroundColor Green
        } else {
            Write-Host "[INFO] nvidia-smi returned a non-zero exit code; proceeding with CPU-only PyTorch." -ForegroundColor Yellow
        }
    } else {
        Write-Host "[INFO] No NVIDIA GPU detected (nvidia-smi not found). Installing CPU-only PyTorch."
    }
} else {
    Write-Host "[INFO] -CpuOnly specified. Skipping CUDA detection and installing CPU-only PyTorch."
}

$CudaVerified = $false
if ($HasNvidiaGpu) {
    $CudaChannels = @(
        "https://download.pytorch.org/whl/cu126",
        "https://download.pytorch.org/whl/cu124"
    )

    foreach ($IndexUrl in $CudaChannels) {
        Write-Host "[INFO] Attempting CUDA-enabled PyTorch install from $IndexUrl..."
        & $VenvPython -m pip install --upgrade torch --index-url $IndexUrl
        if ($LASTEXITCODE -eq 0) {
            $CheckOut = (& $VenvPython -c "import torch; print('CUDA_OK=' + str(torch.cuda.is_available())); print('GPU=' + (torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'none'))" 2>&1) -join "`n"
            Write-Host $CheckOut
            if ($LASTEXITCODE -eq 0 -and $CheckOut -match "CUDA_OK=True") {
                $CudaVerified = $true
                Write-Host "[OK] CUDA PyTorch verified and active." -ForegroundColor Green
                break
            } else {
                Write-Host "[WARN] CUDA PyTorch installed from $IndexUrl, but torch.cuda.is_available() is False (likely driver mismatch)." -ForegroundColor Yellow
            }
        } else {
            Write-Host "[WARN] PyTorch wheel install failed from $IndexUrl." -ForegroundColor Yellow
        }
    }

    if (-not $CudaVerified) {
        Write-Host "[WARN] CUDA installation or verification failed. Falling back to CPU-only PyTorch automatically..." -ForegroundColor Yellow
        Install-CpuTorch
    }
} else {
    Install-CpuTorch
}

# 4. Install remaining backend dependencies without overwriting the selected PyTorch build
Write-Host "[INFO] Installing remaining backend dependencies..."
$NonTorchReqs = Get-Content $RequirementsPath | Where-Object {
    $line = $_.Trim()
    $line -ne "" -and -not $line.StartsWith("#") -and -not ($line -match "^torch([<>=!~].*)?$")
}
$TempReqFile = Join-Path $env:TEMP "indolecture_requirements_no_torch.txt"
Set-Content -Path $TempReqFile -Value $NonTorchReqs -Encoding UTF8
try {
    & $VenvPython -m pip install -r $TempReqFile
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Failed to install backend requirements." -ForegroundColor Red
        exit 1
    }
} finally {
    if (Test-Path $TempReqFile) {
        Remove-Item $TempReqFile -Force
    }
}

# 5. Verify PyTorch & report CUDA/CPU status
Write-Host "[INFO] Verifying Python ML stack..."
& $VenvPython -c "
import sys, torch, transformers, fastapi, soundfile, scipy
cuda_ok = bool(torch.cuda.is_available())
gpu = torch.cuda.get_device_name(0) if cuda_ok else 'none'
device = 'cuda' if cuda_ok else 'cpu'
print(f'[OK] Python: {sys.version.split()[0]}')
print(f'[OK] PyTorch: {torch.__version__} | Transformers: {transformers.__version__}')
print(f'[OK] CUDA available: {cuda_ok} (GPU: {gpu}) -> Active inference device: {device.upper()}')
"
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] PyTorch/Transformers verification failed." -ForegroundColor Red
    exit 1
}

# 6. Check local fine-tuned Whisper model directory
$ModelCandidates = @()
if ($env:INDOLECTURE_MODEL_PATH) {
    $ModelCandidates += $env:INDOLECTURE_MODEL_PATH
}
$ModelCandidates += (Join-Path $RepoRoot "model\whisper-small-id")
$ModelCandidates += (Join-Path $RepoRoot "models\whisper-small-id")

$FoundModelDir = $null
foreach ($Candidate in $ModelCandidates) {
    if (Test-Path -Path $Candidate -PathType Container) {
        $FoundModelDir = $Candidate
        break
    }
}

if ($FoundModelDir) {
    Write-Host "[OK] Local fine-tuned model directory found: $FoundModelDir" -ForegroundColor Green
    $RequiredFiles = @(
        "model.safetensors",
        "config.json",
        "generation_config.json",
        "tokenizer.json",
        "tokenizer_config.json",
        "preprocessor_config.json",
        "processor_config.json"
    )
    $Missing = @()
    foreach ($File in $RequiredFiles) {
        if (-not (Test-Path (Join-Path $FoundModelDir $File))) {
            $Missing += $File
        }
    }
    if ($Missing.Count -gt 0) {
        Write-Host "[WARN] Model directory is missing required files: $($Missing -join ', ')" -ForegroundColor Yellow
    } elseif (-not $SkipValidation) {
        Write-Host "[INFO] Running model validation..."
        & $VenvPython (Join-Path $BackendDir "scripts\validate_model.py")
    }
} else {
    Write-Host "[WARN] Local fine-tuned model folder was NOT found." -ForegroundColor Yellow
    Write-Host "       Copy your whisper-small-id folder to: $RepoRoot\model\whisper-small-id\"
    Write-Host "       (or set the INDOLECTURE_MODEL_PATH environment variable)."
}

Write-Host "=== Windows backend setup complete ===" -ForegroundColor Green
