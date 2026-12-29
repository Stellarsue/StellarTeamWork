// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcMainInvokeEvent } from "electron";
import { constants } from "fs";
import { setupLocalDirectory } from "./local-directory";

const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  showOpenDialog: vi.fn(),
  fromWebContents: vi.fn(),
  stat: vi.fn(),
  access: vi.fn(),
  execFile: vi.fn(),
}));
vi.mock("electron", () => ({
  ipcMain: { handle: mocks.handle },
  dialog: { showOpenDialog: mocks.showOpenDialog },
  BrowserWindow: { fromWebContents: mocks.fromWebContents },
}));
vi.mock("fs/promises", () => ({ stat: mocks.stat, access: mocks.access }));
vi.mock("child_process", () => ({ execFile: mocks.execFile }));

const event = { sender: {} } as IpcMainInvokeEvent;
function invoke(channel: string, ...args: unknown[]) {
  const handler = mocks.handle.mock.calls.find(([name]) => name === channel)?.[1];
  if (!handler) throw new Error(`Missing handler: ${channel}`);
  return handler(event, ...args);
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.fromWebContents.mockReturnValue({});
  setupLocalDirectory(() => null);
});

describe("local directory picker IPC", () => {
  it("returns the selected folder and requests one directory with a starting path", async () => {
    mocks.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ["/projects/demo"] });
    await expect(invoke("local-directory:pick", "/projects")).resolves.toEqual({
      ok: true, path: "/projects/demo", basename: "demo",
    });
    expect(mocks.showOpenDialog).toHaveBeenCalledWith({}, {
      properties: ["openDirectory", "createDirectory"], defaultPath: "/projects",
    });
  });

  it.each([
    { canceled: true, filePaths: ["/projects/demo"] },
    { canceled: false, filePaths: [] },
  ])("preserves cancellation for %j", async (result) => {
    mocks.showOpenDialog.mockResolvedValue(result);
    await expect(invoke("local-directory:pick")).resolves.toEqual({ ok: false, reason: "cancelled" });
  });

  it("reports native dialog errors", async () => {
    mocks.showOpenDialog.mockRejectedValue(new Error("Dialog unavailable"));
    await expect(invoke("local-directory:pick")).resolves.toEqual({
      ok: false, reason: "error", error: "Dialog unavailable",
    });
  });
});

describe("local directory validation IPC", () => {
  it("accepts a readable and writable directory", async () => {
    mocks.stat.mockResolvedValueOnce({ isDirectory: () => true }).mockRejectedValue(new Error("No git entry"));
    mocks.access.mockResolvedValue(undefined);
    await expect(invoke("local-directory:validate", "/projects/demo")).resolves.toEqual({
      ok: true, is_git_repo: false,
    });
    expect(mocks.access).toHaveBeenCalledWith("/projects/demo", constants.R_OK);
    expect(mocks.access).toHaveBeenCalledWith("/projects/demo", constants.W_OK);
  });

  it("rejects files even if returned by a broken native picker", async () => {
    mocks.stat.mockResolvedValue({ isDirectory: () => false });
    await expect(invoke("local-directory:validate", "/projects/file.txt")).resolves.toEqual({
      ok: false, reason: "not_a_directory",
    });
  });

  it.each([
    [constants.R_OK, "not_readable"],
    [constants.W_OK, "not_writable"],
  ])("preserves permission failure %s", async (mode, reason) => {
    mocks.stat.mockResolvedValue({ isDirectory: () => true });
    mocks.access.mockImplementation(async (_path, requestedMode) => {
      if (requestedMode === mode) throw new Error("Permission denied");
    });
    await expect(invoke("local-directory:validate", "/projects/demo")).resolves.toEqual({ ok: false, reason });
  });
});

describe("local git history IPC", () => {
  it("returns the latest commits in a normalized shape", async () => {
    mocks.execFile.mockImplementation((_command, _args, _options, callback) => {
      callback(null, {
        stdout: [
          "abcdef1234567890\x1fabcdef1\x1fparent1234567890 secondparent123456\x1fAda Lovelace\x1f2026-12-28T12:00:00+00:00\x1fAdd project history\x1e",
          "0123456789abcdef\x1f0123456\x1f\x1fGrace Hopper\x1f2026-12-27T12:00:00+00:00\x1fFix the sidebar\x1e",
        ].join(""),
      });
    });

    await expect(invoke("local-directory:git-history", "/projects/demo", 2)).resolves.toEqual({
      ok: true,
      commits: [
        {
          sha: "abcdef1234567890",
          short_sha: "abcdef1",
          parent_shas: ["parent1234567890", "secondparent123456"],
          message: "Add project history",
          author_name: "Ada Lovelace",
          authored_at: "2026-12-28T12:00:00+00:00",
          url: null,
        },
        {
          sha: "0123456789abcdef",
          short_sha: "0123456",
          parent_shas: [],
          message: "Fix the sidebar",
          author_name: "Grace Hopper",
          authored_at: "2026-12-27T12:00:00+00:00",
          url: null,
        },
      ],
    });
    expect(mocks.execFile.mock.calls[0]?.[0]).toBe("git");
  });

  it("reports non-repositories without exposing a process error", async () => {
    mocks.execFile.mockImplementation((_command, _args, _options, callback) => {
      callback(
        Object.assign(new Error("git failed"), {
          code: 128,
          stderr: "fatal: not a git repository",
        }),
      );
    });

    await expect(invoke("local-directory:git-history", "/projects/demo")).resolves.toEqual({
      ok: false,
      commits: [],
      reason: "not_repo",
    });
  });
});
