"""Install the direct local Codex gateway as a per-user macOS launch agent."""
import argparse
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
LABEL = "local.multica.codex-gateway"
APP = Path.home() / "Library/Application Support/Multica/LocalCodex"
PLIST = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
DOMAIN = "gui/" + str(os.getuid())


def env_value(name):
    env = ROOT / ".env"
    if not env.exists():
        return ""
    for line in env.read_text().splitlines():
        if line.startswith(name + "="):
            return line.split("=", 1)[1].strip()
    return ""


def main():
    if sys.platform != "darwin" or os.getuid() == 0:
        raise SystemExit("Run as the developer account on macOS.")
    parser = argparse.ArgumentParser(description="Install the direct Stellarsue Codex gateway")
    parser.add_argument("--backend-url", required=True, help="Remote Stellarsue web/API origin")
    parser.add_argument("--public-origin", required=True, help="Origin opened in the browser")
    parser.add_argument(
        "--binary",
        default=str(ROOT / ".multica/local-login/login"),
        help="Path to the gateway binary built from deploy/local-mac",
    )
    args = parser.parse_args()

    reader_key = env_value("LOCAL_CODEX_READER_KEY")
    if len(reader_key) != 64 or any(c not in "0123456789abcdef" for c in reader_key):
        raise SystemExit("Run install-reader.py first so LOCAL_CODEX_READER_KEY is available.")

    source = Path(args.binary).expanduser()
    if not source.is_file():
        raise SystemExit(f"Gateway binary not found: {source}. Build deploy/local-mac/*.go first.")

    os.umask(0o077)
    APP.mkdir(mode=0o700, parents=True, exist_ok=True)
    PLIST.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = APP / "gateway"
    shutil.copyfile(source, target)
    target.chmod(0o700)

    config = {
        "Label": LABEL,
        "RunAtLoad": True,
        "KeepAlive": True,
        "ProgramArguments": [str(target)],
        "WorkingDirectory": str(APP),
        "ProcessType": "Background",
        "ThrottleInterval": 10,
        "EnvironmentVariables": {
            "LOCAL_CODEX_DIRECT": "true",
            "LOCAL_CODEX_READER_KEY": reader_key,
            "LOCAL_CODEX_READER_URL": "http://127.0.0.1:47361",
            "LOCAL_CODEX_BACKEND_URL": args.backend_url.rstrip("/"),
            "LOCAL_CODEX_PUBLIC_ORIGIN": args.public_origin.rstrip("/"),
            "LOCAL_CODEX_GATEWAY_ADDR": "127.0.0.1:47362",
        },
    }
    PLIST.write_bytes(plistlib.dumps(config))
    subprocess.run(["launchctl", "bootout", DOMAIN + "/" + LABEL], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    subprocess.run(["launchctl", "bootstrap", DOMAIN, str(PLIST)], check=True)
    print("Local Codex gateway installed and started on http://127.0.0.1:47362")


if __name__ == "__main__":
    main()
