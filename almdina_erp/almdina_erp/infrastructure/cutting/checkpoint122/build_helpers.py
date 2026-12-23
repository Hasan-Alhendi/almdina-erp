"""Explicit test-environment build; never compile on an order request."""
import os
from pathlib import Path
import subprocess

if __name__ == "__main__":
    folder = Path(__file__).resolve().parent / "cpp"
    for name in ("construct115c", "construct115d"):
        subprocess.run(["g++", "-std=c++17", "-O3", str(folder / (name + ".cpp")),
                        "-o", str(folder / (name + (".exe" if os.name == "nt" else "")))], check=True)
