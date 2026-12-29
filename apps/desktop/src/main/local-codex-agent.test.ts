import { describe, expect, it, vi } from "vitest";
import { join } from "node:path";
vi.mock("electron", () => ({ app: { getAppPath: () => "/repo/apps/desktop" } }));
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: false } }));
import { localCodexAgentBinaryPath } from "./local-codex-agent";

describe("local Codex agent resource path", () => {
  it("uses the unpacked development resource", () => {
    expect(
      localCodexAgentBinaryPath({
        appPath: "/repo/apps/desktop",
        resourcesPath: "/electron/resources",
        platform: "darwin",
        development: true,
      }),
    ).toBe(join("/repo/apps/desktop", "resources", "local-codex-agent", "multica-local-codex-agent"));
  });

  it("uses the packaged resources directory and Windows extension", () => {
    expect(
      localCodexAgentBinaryPath({
        appPath: "/repo/apps/desktop",
        resourcesPath: "C:\\Program Files\\Stellarsue\\resources",
        platform: "win32",
        development: false,
      }),
    ).toBe(join("C:\\Program Files\\Stellarsue\\resources", "local-codex-agent", "multica-local-codex-agent.exe"));
  });
});
