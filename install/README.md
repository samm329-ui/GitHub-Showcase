# Install scripts

One-click setup for each half of the stack, per operating system. Run them in
order from the repository root:

| Step | Windows | Linux | macOS (double-click in Finder, or Terminal) |
| --- | --- | --- | --- |
| 1. Node environment | `install\node.bat` | `./install/node.sh` | `install/node.command` |
| 2. Python environment | `install\python.bat` | `./install/python.sh` | `install/python.command` |

What they do:

- **node** — checks Node.js ≥ 22.5, runs `npm install`, then `npm run check`.
- **python** — finds a working Python ≥ 3.10 (skips the Microsoft Store stub on
  Windows), creates a repo-local virtual environment (`.venv/`), installs
  `requirements.txt` (Chatterbox-Turbo 350M + PyTorch), and prefetches the
  `ResembleAI/chatterbox-turbo` checkpoint into the Hugging Face cache
  (~1.5 GB, one time — set `SKIP_MODELS=1` to let the first synthesis fetch it).
  On Windows with an NVIDIA GPU it also swaps in the CUDA build of PyTorch
  (~2.5 GB), because the PyPI Windows wheel is CPU-only; Linux wheels already
  include CUDA and macOS wheels provide MPS on Apple silicon. The pipeline
  auto-detects `.venv`; you never need to activate it by hand.

After both:

```bash
# Windows
run.bat        # or: run.bat github  /  run.bat news

# Linux / macOS
./run.sh       # or: ./run.sh github / ./run.sh news
run.command    # same thing (macOS double-click)
```

If anything fails, the scripts stop with the exact install command for your OS.
Nothing is modified outside this repository and your Python environment; the
TTS checkpoint lands in the Hugging Face cache. Pin a local snapshot with
`CHATTERBOX_MODEL_DIR` if you prefer it inside the repo.
