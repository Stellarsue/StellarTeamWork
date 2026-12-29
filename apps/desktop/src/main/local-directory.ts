import { ipcMain, dialog, BrowserWindow } from "electron";
import { access, stat } from "fs/promises";
import { constants as fsConstants } from "fs";
import { execFile } from "child_process";
import { basename, dirname, isAbsolute, join } from "path";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

export interface PickDirectoryResult {
  ok: boolean;
  path?: string;
  basename?: string;
  /** Set when ok=false. "cancelled" = user dismissed; otherwise an error blurb. */
  reason?: "cancelled" | "no_window" | "error";
  error?: string;
}

export interface ValidateLocalDirectoryResult {
  ok: boolean;
  /** When ok=false, identifies which check failed so the renderer can render a
   *  specific message without parsing free-form text. */
  reason?:
    | "not_absolute"
    | "not_found"
    | "not_a_directory"
    | "not_readable"
    | "not_writable"
    | "error";
  error?: string;
  /**
   * Whether the directory sits inside a git working tree. Only set when ok=true.
   *
   * Worktree execution mode requires a git repo, and only the desktop app can
   * see the filesystem — the server cannot. Reporting it here lets the picker
   * disable that mode with a reason at selection time, instead of letting the
   * user save a resource whose very first task fails.
   */
  is_git_repo?: boolean;
}

export interface GitCommit {
  sha: string;
  short_sha: string;
  parent_shas: string[];
  message: string;
  author_name: string;
  authored_at: string | null;
  url: null;
}

export interface GitHistoryResult {
  ok: boolean;
  commits: GitCommit[];
  reason?: "not_absolute" | "not_repo" | "unsupported" | "error";
  error?: string;
}

async function validateLocalDirectory(
  path: string,
): Promise<ValidateLocalDirectoryResult> {
  if (!path || !isAbsolute(path)) {
    return { ok: false, reason: "not_absolute" };
  }
  try {
    const st = await stat(path);
    if (!st.isDirectory()) return { ok: false, reason: "not_a_directory" };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { ok: false, reason: "not_found" };
    return { ok: false, reason: "error", error: errorMessage(err) };
  }
  try {
    await access(path, fsConstants.R_OK);
  } catch {
    return { ok: false, reason: "not_readable" };
  }
  try {
    await access(path, fsConstants.W_OK);
  } catch {
    return { ok: false, reason: "not_writable" };
  }
  return { ok: true, is_git_repo: await isInsideGitWorkTree(path) };
}

const GIT_HISTORY_SEPARATOR = "\x1e";
const GIT_FIELD_SEPARATOR = "\x1f";

function parseGitHistory(stdout: string): GitCommit[] {
  return stdout
    .split(GIT_HISTORY_SEPARATOR)
    .map((record) => record.trim())
    .filter(Boolean)
    .flatMap((record) => {
      const [
        sha = "",
        shortSha = "",
        parentShas = "",
        authorName = "",
        authoredAt = "",
        message = "",
      ] = record.split(GIT_FIELD_SEPARATOR);
      if (!sha || !shortSha) return [];
      return [
        {
          sha,
          short_sha: shortSha,
          parent_shas: parentShas.trim().split(/\s+/).filter(Boolean),
          message,
          author_name: authorName,
          authored_at: authoredAt || null,
          url: null,
        },
      ];
    });
}

function isNotGitRepositoryError(error: unknown): boolean {
  const candidate = error as { code?: unknown; stderr?: unknown };
  return (
    candidate.code === 128 ||
    (typeof candidate.stderr === "string" &&
      /not a git repository|not currently on a branch/i.test(candidate.stderr))
  );
}

function isEmptyGitRepositoryError(error: unknown): boolean {
  const candidate = error as { stderr?: unknown };
  return (
    typeof candidate.stderr === "string" &&
    /does not have any commits yet|does not have any commits/i.test(candidate.stderr)
  );
}

export async function readGitHistory(
  path: string,
  limit = 8,
): Promise<GitHistoryResult> {
  if (!path || !isAbsolute(path)) {
    return { ok: false, commits: [], reason: "not_absolute" };
  }

  const count = Math.min(20, Math.max(1, Math.floor(limit) || 8));
  try {
    const result = await execFileAsync(
      "git",
      [
        "-C",
        path,
        "log",
        "-n",
        String(count),
        "--date=iso-strict",
        `--pretty=format:%H${GIT_FIELD_SEPARATOR}%h${GIT_FIELD_SEPARATOR}%P${GIT_FIELD_SEPARATOR}%an${GIT_FIELD_SEPARATOR}%aI${GIT_FIELD_SEPARATOR}%s${GIT_HISTORY_SEPARATOR}`,
      ],
      { maxBuffer: 512 * 1024 },
    );
    return { ok: true, commits: parseGitHistory(String(result.stdout ?? "")) };
  } catch (error) {
    if (isEmptyGitRepositoryError(error)) {
      return { ok: true, commits: [] };
    }
    if (isNotGitRepositoryError(error)) {
      return { ok: false, commits: [], reason: "not_repo" };
    }
    return { ok: false, commits: [], reason: "error", error: errorMessage(error) };
  }
}

/**
 * Walks up from `path` looking for a `.git` entry, mirroring how git itself
 * resolves a working tree — so a subdirectory of a repo reports true, matching
 * what the daemon does with `rev-parse --show-toplevel` at task time.
 *
 * `.git` is accepted as either a directory (ordinary clone) or a file (a linked
 * worktree, where it holds a gitdir pointer). Any error means "can't tell",
 * which is reported as not-a-repo: this only drives a UI hint, and the daemon
 * re-checks authoritatively before running anything.
 */
async function isInsideGitWorkTree(path: string): Promise<boolean> {
  let current = path;
  for (;;) {
    try {
      await stat(join(current, ".git"));
      return true;
    } catch {
      // Not here — keep walking up.
    }
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function setupLocalDirectory(
  windowGetter: () => BrowserWindow | null,
): void {
  ipcMain.handle(
    "local-directory:pick",
    async (event, defaultPath?: string): Promise<PickDirectoryResult> => {
      const win =
        BrowserWindow.fromWebContents(event.sender) ?? windowGetter();
      if (!win) return { ok: false, reason: "no_window" };
      try {
        const result = await dialog.showOpenDialog(win, {
          // Multiple-selection is intentionally disabled — a project_resource
          // points at a single directory, and the create flow expects one
          // path per click. Multi-add would have to be a separate UX.
          properties: ["openDirectory", "createDirectory"],
          ...(defaultPath ? { defaultPath } : {}),
        });
        if (result.canceled || result.filePaths.length === 0) {
          return { ok: false, reason: "cancelled" };
        }
        const picked = result.filePaths[0];
        if (!picked) return { ok: false, reason: "cancelled" };
        return { ok: true, path: picked, basename: basename(picked) };
      } catch (err) {
        return { ok: false, reason: "error", error: errorMessage(err) };
      }
    },
  );

  ipcMain.handle(
    "local-directory:validate",
    (_event, path: string): Promise<ValidateLocalDirectoryResult> =>
      validateLocalDirectory(path),
  );

  ipcMain.handle(
    "local-directory:git-history",
    (_event, path: string, limit?: number): Promise<GitHistoryResult> =>
      readGitHistory(path, limit),
  );
}
