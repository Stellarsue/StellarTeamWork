"""Install or refresh the current user's loopback-only Codex reader on macOS."""
import os
from pathlib import Path
import plistlib
import secrets
import shutil
import subprocess
import sys
import time
from urllib.request import Request, build_opener, ProxyHandler

ROOT = Path(__file__).resolve().parents[2]
LABEL = "local.multica.codex-reader"
APP = Path.home() / "Library/Application Support/Multica/LocalCodex"
PLIST = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
DOMAIN = "gui/" + str(os.getuid())


def key(name):
    env = ROOT / ".env"
    value = next((line.split("=", 1)[1].strip() for line in env.read_text().splitlines()
                  if line.startswith(name + "=")), None)
    if value is None:
        value = secrets.token_hex(32)
        with env.open("a") as out:
            out.write("\n" + name + "=" + value + "\n")
    if len(value) != 64 or not all(c in "0123456789abcdef" for c in value):
        raise SystemExit("Invalid " + name)
    return value


def main():
    if sys.platform != "darwin" or os.getuid() == 0:
        raise SystemExit("Run as the developer account on macOS.")
    os.umask(0o077)
    env = ROOT / ".env"
    if env.stat().st_mode & 0o077:
        raise SystemExit("Protect .env first with chmod 600 .env")
    config = {
        "Label": LABEL, "RunAtLoad": True, "KeepAlive": True,
        "ProgramArguments": ["/usr/bin/python3", "-B", "-E", "-s", str(APP / "server.py")],
        "WorkingDirectory": str(APP), "ProcessType": "Background", "ThrottleInterval": 10,
    }
    if PLIST.exists() and plistlib.loads(PLIST.read_bytes()).get("Label") != LABEL:
        raise SystemExit("Unexpected existing launch agent")
    key("LOCAL_CODEX_DEVICE_KEY")
    secret = key("LOCAL_CODEX_READER_KEY")
    APP.mkdir(mode=0o700, parents=True, exist_ok=True)
    PLIST.parent.mkdir(parents=True, exist_ok=True)
    for name in ("reader.py", "server.py", "app.js", "app.css", "index.html"):
        shutil.copyfile(ROOT / "deploy/local-codex" / name, APP / name)
    (APP / "reader.key").write_text(secret)
    PLIST.write_bytes(plistlib.dumps(config))
    subprocess.run(["launchctl", "bootout", DOMAIN + "/" + LABEL],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    subprocess.run(["launchctl", "bootstrap", DOMAIN, str(PLIST)], check=True)
    # Verify only the status, without persisting any returned metadata.
    req = Request("http://127.0.0.1:47361/index", data=b"{}", headers={"Authorization": "Bearer " + secret})
    opener = build_opener(ProxyHandler({}))
    for _ in range(25):
        try:
            with opener.open(req, timeout=4) as result:
                result.read()
                if result.status == 200:
                    print("Local Codex reader ready")
                    return
        except OSError:
            time.sleep(0.3)
    raise SystemExit("Check launchctl print " + DOMAIN + "/" + LABEL)


if __name__ == "__main__":
    main()
