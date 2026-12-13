#!/data/data/com.termux/files/usr/bin/bash
# Termux Python packages: pandas/numpy/pillow from pkg (prebuilt), the rest from ../requirements.txt.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
pkg install -y python python-pip python-pandas python-numpy python-pillow rust
pip install --no-cache-dir -r "$here/requirements.txt"
python - <<'PY'
import importlib
for m in ("pandas", "numpy", "boto3", "fastapi", "uvicorn", "pydantic"):
    mod = importlib.import_module(m)
    print(f"{m:<9} {getattr(mod, '__version__', 'ok')}")
PY
