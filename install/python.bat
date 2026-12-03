@echo off
rem GitHub Showcase / Lazy News - Python environment installer (Windows)
rem Linux/macOS: use install\python.sh
rem
rem Creates a repo-local virtual environment (.venv), installs requirements.txt
rem and (optionally) prefetches the Chatterbox-Turbo 350M checkpoint into the
rem Hugging Face cache. The pipeline auto-detects .venv - no activation needed.
setlocal enabledelayedexpansion
cd /d "%~dp0.."

echo === Installing the Python environment (.venv) ===
echo.

rem ---- 1. interpreter ------------------------------------------------------
set "PY="
set "PYARGS="
where py >nul 2>nul && set "PY=py" && set "PYARGS=-3"
if not defined PY (
  where python >nul 2>nul && set "PY=python" && set "PYARGS="
)
if not defined PY (
  echo No Python found on PATH.
  echo.
  echo Install Python 3.10 or newer from https://www.python.org/downloads/ - check "Add python.exe to PATH" -
  echo then re-run this file.
  pause
  exit /b 1
)

%PY% %PYARGS% -c "import sys; v = sys.version_info; sys.exit(0 if v >= (3, 10) else 1)" || (
  echo Python ^>= 3.10 is required by chatterbox-tts.
  pause
  exit /b 1
)
for /f "tokens=*" %%v in ('%PY% %PYARGS% --version') do echo %%v - OK

rem ---- 2. virtual environment ------------------------------------------------
if not exist .venv (
  echo Creating the virtual environment (.venv^)…
  %PY% %PYARGS% -m venv .venv
  if errorlevel 1 (
    echo.
    echo Could not create the virtual environment.
    echo Make sure "venv" is checked in the Python installer, or reinstall from python.org.
    pause
    exit /b 1
  )
) else (
  echo Reusing existing .venv
)

set "VENV_PY=.venv\Scripts\python.exe"
%VENV_PY% -m pip install --upgrade pip --quiet || goto :fail

rem ---- 3. dependencies -------------------------------------------------------
echo Installing Python dependencies (chatterbox-tts, soundfile, faster-whisper, ...).
echo This downloads PyTorch and friends (a few hundred MB the first time).
%VENV_PY% -m pip install -r requirements.txt || goto :fail

rem ---- 3b. CUDA build when an NVIDIA GPU is present --------------------------
rem Plain PyPI PyTorch is CPU-only, so a machine with a GPU would still
rem synthesise on the CPU. Swap in the CUDA build of the same version; the
rem wrapper picks it up through CHATTERBOX_DEVICE=auto with no configuration.
where nvidia-smi >nul 2>nul
if errorlevel 1 goto :no-gpu
%VENV_PY% -c "import torch, sys; sys.exit(0 if torch.cuda.is_available() else 1)" >nul 2>nul
if not errorlevel 1 (
  echo NVIDIA GPU detected - PyTorch already uses CUDA.
  goto :no-gpu
)
for /f "delims=" %%v in ('%VENV_PY% -c "import torch; print(torch.__version__.split(chr(43))[0])"') do set "TORCHVER=%%v"
echo NVIDIA GPU detected - installing the CUDA build of PyTorch !TORCHVER! (about 2.5 GB)…
%VENV_PY% -m pip install --index-url https://download.pytorch.org/whl/cu124 --no-deps --force-reinstall torch==!TORCHVER! torchaudio==!TORCHVER!
if errorlevel 1 echo   CUDA build unavailable - keeping the CPU build.
:no-gpu

rem ---- 4. Chatterbox-Turbo checkpoint (~1.5 GB, one time) --------------------
if "%SKIP_MODELS%"=="1" goto :skip-models
echo Prefetching Chatterbox-Turbo (ResembleAI/chatterbox-turbo^)…
%VENV_PY% -c "from huggingface_hub import snapshot_download; snapshot_download('ResembleAI/chatterbox-turbo', allow_patterns=['*.safetensors','*.json','*.txt','*.pt','*.model']); print('Chatterbox-Turbo checkpoint ready')" || goto :model-fail
goto :done

:skip-models
echo SKIP_MODELS=1 - skipping the Chatterbox-Turbo prefetch.
echo The first synthesis will download the checkpoint automatically.

:done
echo.
echo Python environment OK:  .venv
echo The pipeline finds it automatically (no need to activate).
echo.
echo Sanity check:  .venv\Scripts\python.exe -c "import torch, chatterbox.tts_turbo, soundfile, faster_whisper; print('imports OK')"
pause
exit /b 0

:model-fail
echo.
echo Checkpoint prefetch failed. The first synthesis will retry the download;
echo or set HF_TOKEN if the Hugging Face rate limit is hit.
pause
exit /b 1

:fail
echo.
echo Installation failed. See the log above.
pause
exit /b 1
