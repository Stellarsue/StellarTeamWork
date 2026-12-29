#!/usr/bin/env python3
"""Build the local Codex reader and gateway into one executable.

PyInstaller is intentionally invoked through the current Python interpreter so
the build uses the same virtual environment as the caller. CI runs this script
once per operating-system and architecture and publishes the resulting file as
the Desktop resource or the web-only helper installer payload.
"""

from pathlib import Path
import os
import subprocess
import sys
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
OUTPUT = Path(os.environ.get("LOCAL_CODEX_AGENT_OUTPUT", str(HERE / "dist"))).expanduser()
NAME = "multica-local-codex-agent"


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="multica-local-agent-build-") as build_dir:
        command = [
            sys.executable,
            "-m",
            "PyInstaller",
            "--noconfirm",
            "--clean",
            "--onefile",
            "--name",
            NAME,
            "--distpath",
            str(OUTPUT),
            "--workpath",
            build_dir,
            "--specpath",
            build_dir,
            "--add-data",
            f"{HERE / 'reader.py'}{os.pathsep}.",
            str(HERE / "agent.py"),
        ]
        subprocess.run(command, cwd=ROOT, check=True)
    binary = OUTPUT / (NAME + (".exe" if sys.platform == "win32" else ""))
    if not binary.is_file():
        raise SystemExit(f"PyInstaller did not produce {binary}")
    print(binary)


if __name__ == "__main__":
    main()
