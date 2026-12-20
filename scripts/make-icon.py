"""Renders assets/icon.svg (the vector master of the Noteforge icon) to a 1024 px PNG.

    pip install resvg_py
    python3 scripts/make-icon.py assets/icon-1024.png
    cd crates/app && cargo tauri icon ../../assets/icon-1024.png   (makes every size)
"""
import sys
import resvg_py

out = sys.argv[1] if len(sys.argv) > 1 else "assets/icon-1024.png"
open(out, "wb").write(bytes(resvg_py.svg_to_bytes(svg_path="assets/icon.svg", width=1024, height=1024)))
