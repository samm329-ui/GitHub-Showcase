#!/bin/bash
# GitHub Showcase / Lazy News — Python environment installer (Linux & macOS)
# Windows: use install\python.bat
#
# Creates a repo-local virtual environment (.venv), installs requirements.txt
# and (optionally) prefetches the Chatterbox-Turbo 350M checkpoint into the
# Hugging Face cache. The pipeline auto-detects .venv — no activation by hand.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "=== Installing the Python environment (.venv) ==="
echo

# ---- 1. interpreter ------------------------------------------------------
# chatterbox-tts needs Python >= 3.10. Checking that it actually RUNS is
# important: on Windows `python3` may be the Store stub (present, not a Python).
PY=""
for candidate in python python3 py; do
  if command -v "$candidate" >/dev/null 2>&1; then
    if "$candidate" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' >/dev/null 2>&1; then
      PY="$candidate"
      break
    fi
  fi
done
if [ -z "$PY" ]; then
  echo "No working Python >= 3.10 found on PATH."
  echo
  echo "Install it first, then re-run this file:"
  echo "  Windows       : https://www.python.org/downloads/  (check 'Add python.exe to PATH')"
  echo "  Debian/Ubuntu : sudo apt update && sudo apt install python3 python3-venv python3-pip"
  echo "  Fedora/RHEL   : sudo dnf install python3"
  echo "  Arch          : sudo pacman -S python"
  echo "  macOS (brew)  : brew install python"
  exit 1
fi
echo "$("$PY" --version) — OK"

# ---- 2. virtual environment ----------------------------------------------
if [ ! -d .venv ]; then
  echo "Creating the virtual environment (.venv)…"
  if ! $PY -m venv .venv; then
    echo
    echo "Could not create the virtual environment."
    echo "On Debian/Ubuntu the venv module is separate:  sudo apt install python3-venv python3-pip"
    echo "…or install into your user site-packages instead:  $PY -m pip install --user -r requirements.txt"
    exit 1
  fi
else
  echo "Reusing existing .venv"
fi

# The venv interpreter lives at .venv/bin/python on Linux/macOS and at
# .venv\Scripts\python.exe on Windows (git bash sees both).
VENV_PY=""
for candidate in ".venv/bin/python" ".venv/Scripts/python.exe"; do
  if [ -x "$candidate" ]; then VENV_PY="$candidate"; break; fi
done
if [ -z "$VENV_PY" ]; then
  echo "The virtual environment was created but its interpreter was not found where expected (.venv)."
  echo "Remove the .venv folder and re-run this file."
  exit 1
fi

"$VENV_PY" -m pip install --upgrade pip --quiet

# ---- 3. dependencies -------------------------------------------------------
echo "Installing Python dependencies (chatterbox-tts, soundfile, faster-whisper, …)…"
echo "This downloads PyTorch and friends (a few hundred MB) the first time."
"$VENV_PY" -m pip install -r requirements.txt

# ---- 4. Chatterbox-Turbo checkpoint (~1.5 GB, one time) --------------------
if [ "${SKIP_MODELS:-0}" = "1" ]; then
  echo "SKIP_MODELS=1 — skipping the Chatterbox-Turbo prefetch."
  echo "The first synthesis will download the checkpoint automatically."
else
  echo "Prefetching Chatterbox-Turbo (ResembleAI/chatterbox-turbo)…"
  "$VENV_PY" - <<'PY'
from huggingface_hub import snapshot_download
snapshot_download(
    "ResembleAI/chatterbox-turbo",
    allow_patterns=["*.safetensors", "*.json", "*.txt", "*.pt", "*.model"],
)
print("Chatterbox-Turbo checkpoint ready in the Hugging Face cache.")
PY
fi

echo
echo "Python environment OK:  .venv"
echo "The pipeline finds it automatically (no need to activate)."
echo
echo "Sanity check:  \"$VENV_PY\" -c \"import torch, chatterbox.tts_turbo, soundfile, faster_whisper; print('imports OK')\""
