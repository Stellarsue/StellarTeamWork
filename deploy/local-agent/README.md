# Stellarsue Local Codex Agent

The Local Agent combines the read-only Codex reader and the loopback gateway
into one process. It reads the current user's Codex files and exposes the same
`/auth/local-codex/` routes used by the Web client. The agent never writes to
Codex databases and only accepts short-lived Stellarsue gateway tokens.

## Development

Run the source agent with Python 3:

```sh
LOCAL_CODEX_BACKEND_URL=http://localhost:8080 \
LOCAL_CODEX_PUBLIC_ORIGIN=http://localhost:3000 \
python3 deploy/local-agent/agent.py
```

The agent listens on `127.0.0.1:47362` by default. Set
`LOCAL_CODEX_GATEWAY_ADDR` to override the address and
`LOCAL_CODEX_DIRECTORY` to point at a different Codex directory.

## Release build

CI builds one self-contained executable per operating system and architecture.
The release assets are named `multica-local-codex-agent-<platform>-<arch>`.
Users do not need Go, Python, or separate reader and gateway services.

For a Web-only installation, download the matching release asset and run the
user-level installer from this directory. The installer keeps the Agent on
`127.0.0.1:47362`, starts it when the user signs in, and stops the legacy
reader/gateway pair when one is present.

Linux:

```bash
deploy/local-agent/install-linux.sh \
  https://multica.example.com \
  https://multica.example.com \
  ./multica-local-codex-agent-linux-x64
```

macOS:

```bash
deploy/local-agent/install-mac.sh \
  https://multica.example.com \
  https://multica.example.com \
  ./multica-local-codex-agent-mac-arm64
```

Windows PowerShell:

```powershell
.\deploy\local-agent\install-windows.ps1 `
  -BackendUrl "https://multica.example.com" `
  -PublicOrigin "https://multica.example.com" `
  -BinaryPath ".\multica-local-codex-agent-windows-x64.exe"
```

The standalone macOS asset must be code-signed for Gatekeeper. The Desktop
package signs the bundled Agent together with the application. Use that
package when the standalone macOS asset is not signed by the release owner.

The browser still needs to be logged in to the configured Stellarsue origin. The
Agent only checks that short-lived session token against `/api/me` before it
reads the current user's local Codex files.

To create a local release binary, the build host needs Python 3 and PyInstaller:

```sh
python3 -m pip install pyinstaller
python3 deploy/local-agent/build.py
```

The output can be copied into the Desktop package's
`resources/local-codex-agent/` directory. Desktop packaging does this
automatically when the matching artifact is present under
`deploy/local-agent/dist/<platform>-<arch>/`.
