import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { app } from "electron";
import { is } from "@electron-toolkit/utils";
import type { RuntimeConfig } from "../shared/runtime-config";

const DEFAULT_GATEWAY_ADDR = "127.0.0.1:47362";

export function localCodexAgentBinaryPath(options: {
  appPath: string;
  resourcesPath: string;
  platform: NodeJS.Platform;
  development: boolean;
}): string {
  const binary = options.platform === "win32" ? "multica-local-codex-agent.exe" : "multica-local-codex-agent";
  const root = options.development ? join(options.appPath, "resources") : options.resourcesPath;
  return join(root, "local-codex-agent", binary);
}

async function executable(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export interface LocalCodexAgentController {
  stop: () => void;
  running: () => boolean;
}

export async function startLocalCodexAgent(
  runtimeConfig: RuntimeConfig,
): Promise<LocalCodexAgentController> {
  const path = localCodexAgentBinaryPath({
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    platform: process.platform,
    development: is.dev,
  });
  if (!(await executable(path))) {
    console.info(`[local-codex] bundled agent not found at ${path}`);
    return { stop: () => undefined, running: () => false };
  }

  const child = spawn(path, [], {
    env: {
      ...process.env,
      LOCAL_CODEX_BACKEND_URL: runtimeConfig.apiUrl,
      LOCAL_CODEX_PUBLIC_ORIGIN: runtimeConfig.appUrl,
      LOCAL_CODEX_GATEWAY_ADDR: process.env.LOCAL_CODEX_GATEWAY_ADDR ?? DEFAULT_GATEWAY_ADDR,
      LOCAL_CODEX_DIRECTORY: process.env.LOCAL_CODEX_DIRECTORY ?? join(homedir(), ".codex"),
    },
    stdio: "ignore",
    windowsHide: true,
  });
  child.once("error", (error) => {
    console.warn("[local-codex] agent failed to start", error);
  });
  child.once("exit", (code, signal) => {
    if (code !== 0 && signal === null) {
      console.warn(`[local-codex] agent exited with code ${code}`);
    }
  });

  return {
    stop: () => {
      if (!child.killed) child.kill();
    },
    running: () => child.exitCode === null && child.signalCode === null,
  };
}

export function stopLocalCodexAgent(controller: LocalCodexAgentController | null): void {
  controller?.stop();
}
