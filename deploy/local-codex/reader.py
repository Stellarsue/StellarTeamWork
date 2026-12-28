"""Read local Codex history and read-only Git worktree diffs."""
from contextlib import closing, contextmanager
import json
from pathlib import Path
import sqlite3
import subprocess

STATE = "state_5.sqlite"
SETTINGS = ".codex-global-state.sqlite"
SETTINGS_JSON = ".codex-global-state.json"
HISTORY = "thread_history_1.sqlite"
USER_THREADS = """
    SELECT id, name, title, cwd, project_id, archived, model, git_branch,
           COALESCE(recency_at_ms, updated_at_ms, updated_at * 1000) AS recent
    FROM threads
    WHERE source IN ('cli', 'vscode', 'appServer', 'app_server', 'desktop')
      AND (thread_source IS NULL OR thread_source = 'user')
      AND attached_thread_parent_id IS NULL
    ORDER BY recent DESC, id
"""
MESSAGES = """
    SELECT item_json, created_at_ms FROM thread_items
    WHERE thread_id = ? AND item_type IN ('userMessage', 'agentMessage')
    ORDER BY rollout_ordinal
"""
GIT_TIMEOUT_SECONDS = 5
MAX_CHANGE_FILES = 200
MAX_PATCH_BYTES = 128 * 1024
MAX_UNTRACKED_FILE_BYTES = 2 * 1024 * 1024


class Reader:
    def __init__(self, directory):
        self.directory = Path(directory)

    @contextmanager
    def connect(self, filename):
        uri = (self.directory / filename).as_uri() + "?mode=ro"
        with closing(sqlite3.connect(uri, uri=True, timeout=2)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA query_only = ON")
            db.execute("PRAGMA trusted_schema = OFF")
            db.execute("PRAGMA temp_store = MEMORY")
            db.execute("BEGIN")
            yield db

    def assignments(self, projects):
        settings = {}
        settings_path = self.directory / SETTINGS
        if settings_path.exists():
            with self.connect(SETTINGS) as db:
                settings = {k: json.loads(v) for k, v in db.execute("""
                    SELECT key, value FROM settings WHERE key IN (
                        'thread-project-assignments', 'projectless-thread-ids',
                        'app-server-project-id-by-legacy-project-id-by-host')
                """)}
        else:
            json_path = self.directory / SETTINGS_JSON
            if json_path.exists():
                raw = json.loads(json_path.read_text())
                settings = {
                    key: raw.get(key)
                    for key in (
                        'thread-project-assignments',
                        'projectless-thread-ids',
                        'app-server-project-id-by-legacy-project-id-by-host',
                    )
                    if key in raw
                }
        # The global settings use legacy IDs. Only map to projects in this local index.
        aliases = {}
        for host in settings.get("app-server-project-id-by-legacy-project-id-by-host", {}).values():
            aliases.update({k: v for k, v in host.items() if v in projects})
        assigned = {}
        for tid, assignment in settings.get("thread-project-assignments", {}).items():
            if assignment.get("projectKind") == "local":
                pid = assignment.get("projectId")
                assigned[tid] = aliases.get(pid, pid)
        return assigned, set(settings.get("projectless-thread-ids", []))

    def index(self):
        with self.connect(STATE) as db:
            projects = {}
            roots = []
            for pid, name, path in db.execute("""
                SELECT p.id, p.name, r.path FROM projects p
                LEFT JOIN project_roots r ON r.project_id = p.id
                ORDER BY p.position, r.position
            """):
                project = projects.setdefault(pid, {"id": pid, "name": name, "paths": []})
                if path:
                    project["paths"].append(path)
                    roots.append((Path(path), pid))
            roots.sort(key=lambda item: len(item[0].parts), reverse=True)
            threads = db.execute(USER_THREADS).fetchall()

        assigned, ungrouped = self.assignments(projects)
        result = []
        for row in threads:
            tid = row["id"]
            pid = row["project_id"] or assigned.get(tid)
            if pid not in projects:
                pid = None
                if tid not in ungrouped and row["cwd"]:
                    cwd = Path(row["cwd"])
                    pid = next((p for root, p in roots if cwd == root or root in cwd.parents), None)
            title = row["name"] or row["title"] or ""
            result.append({
                "id": tid, "project": pid, "title": " ".join(title.split())[:240],
                "updated": row["recent"], "archived": bool(row["archived"]),
                "model": row["model"], "branch": row["git_branch"],
            })
        return {"projects": list(projects.values()), "threads": result}

    @staticmethod
    def messages(db, tid):
        for raw, timestamp in db.execute(MESSAGES, (tid,)):
            try:
                item = json.loads(raw)
            except (TypeError, ValueError):
                # A partially-written rollout should not make the whole
                # conversation unreadable. The next refresh can pick it up
                # once Codex has finished writing the item.
                continue
            if not isinstance(item, dict):
                continue
            if item.get("type") == "userMessage":
                role = "user"
                content = item.get("content")
                if isinstance(content, str):
                    text = content
                elif isinstance(content, dict) and isinstance(content.get("text"), str):
                    text = content["text"]
                elif isinstance(content, list):
                    text = "\n".join(
                        part["text"] for part in content
                        if isinstance(part, dict)
                        and part.get("type") == "text"
                        and isinstance(part.get("text"), str)
                    )
                else:
                    text = ""
            elif item.get("type") == "agentMessage":
                phase = item.get("phase")
                if phase not in (None, "final_answer", "commentary"):
                    continue
                role = "progress" if phase == "commentary" else "assistant"
                text = item.get("text", "")
            else:
                continue
            if isinstance(text, str) and (text.strip() or role == "user"):
                yield {"role": role, "text": text, "time": timestamp}

    def thread(self, tid):
        with self.connect(STATE) as db:
            if not db.execute("SELECT 1 FROM (" + USER_THREADS + ") WHERE id = ?", (tid,)).fetchone():
                raise KeyError
        with self.connect(HISTORY) as db:
            return {"messages": list(self.messages(db, tid))}

    def changes(self, tid):
        """Return the current uncommitted Git changes for a Codex thread's cwd.

        The reader intentionally stays read-only. This endpoint only asks Git
        for the worktree diff and reads untracked files so the web client can
        show the code that is currently visible in the project directory.
        """
        with self.connect(STATE) as db:
            row = db.execute(
                "SELECT cwd FROM (" + USER_THREADS + ") WHERE id = ?", (tid,)
            ).fetchone()
        if not row:
            raise KeyError

        cwd_value = row["cwd"]
        if not isinstance(cwd_value, str) or not cwd_value.strip():
            return _empty_changes()
        cwd = Path(cwd_value).expanduser()
        if not cwd.is_dir():
            return _empty_changes()

        root_result = _run_git(cwd, "rev-parse", "--show-toplevel")
        if root_result is None or root_result.returncode != 0:
            return _empty_changes()
        root_text = root_result.stdout.strip()
        if not root_text:
            return _empty_changes()
        root = Path(root_text)
        if not root.is_dir():
            return _empty_changes()

        status_result = _run_git(root, "status", "--porcelain=v1", "-z", "--untracked-files=all")
        if status_result is None or status_result.returncode != 0:
            return _empty_changes()
        status_paths = _status_paths(status_result.stdout)

        numstat_result = _run_git(
            root,
            "diff",
            "--no-ext-diff",
            "--numstat",
            "--no-renames",
            "-z",
            "HEAD",
            "--",
        )
        stats = _numstat_paths(numstat_result.stdout if numstat_result and numstat_result.returncode == 0 else "")

        ordered_paths = list(status_paths)
        for path in stats:
            if path not in status_paths:
                ordered_paths.append(path)

        files = []
        for path in ordered_paths[:MAX_CHANGE_FILES]:
            code = status_paths.get(path, " M")
            additions, deletions = stats.get(path, (0, 0))
            patch = ""
            binary = False
            file_truncated = False
            if "?" in code:
                file_path = root / path
                additions, binary, file_too_large = _untracked_stats(file_path)
                if file_too_large:
                    file_truncated = True
                elif not binary:
                    patch = _git_patch_for_untracked(root, path)
                elif file_path.exists():
                    patch = f"Binary file {path} cannot be displayed."
            else:
                patch_result = _run_git(
                    root,
                    "diff",
                    "--no-ext-diff",
                    "--no-color",
                    "--unified=3",
                    "--no-renames",
                    "HEAD",
                    "--",
                    path,
                )
                if patch_result is not None:
                    patch = patch_result.stdout
                binary = "Binary files " in patch or "GIT binary patch" in patch

            patch, file_truncated = _limit_patch(patch)
            files.append({
                "path": path,
                "status": _change_status(code),
                "additions": max(0, additions),
                "deletions": max(0, deletions),
                "patch": patch,
                "binary": binary,
                "truncated": file_truncated,
            })

        additions = sum(file["additions"] for file in files)
        deletions = sum(file["deletions"] for file in files)
        return {
            "files": files,
            "additions": additions,
            "deletions": deletions,
            "truncated": len(ordered_paths) > MAX_CHANGE_FILES,
        }

    def search(self, term, include_progress=False):
        # Return IDs only. Never send non-selected transcripts to the client.
        term = term.casefold()
        with self.connect(STATE) as db:
            ids = [r["id"] for r in db.execute(USER_THREADS)]
        with self.connect(HISTORY) as db:
            return {"ids": [tid for tid in ids if any(
                (include_progress or m["role"] != "progress") and term in m["text"].casefold()
                for m in self.messages(db, tid)
            )]}


def _empty_changes():
    return {"files": [], "additions": 0, "deletions": 0, "truncated": False}


def _run_git(directory, *args):
    try:
        return subprocess.run(
            ["git", "-C", str(directory), *args],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=GIT_TIMEOUT_SECONDS,
            check=False,
        )
    except (FileNotFoundError, OSError, subprocess.TimeoutExpired):
        return None


def _status_paths(output):
    paths = {}
    records = output.split("\0")
    index = 0
    while index < len(records):
        record = records[index]
        index += 1
        if len(record) < 4:
            continue
        code = record[:2]
        path = record[3:]
        if not path:
            continue
        paths[path] = code
        # Porcelain -z emits the previous path as a second NUL-delimited
        # record for renames and copies. The new path is the first one.
        if "R" in code or "C" in code:
            index += 1
    return paths


def _numstat_paths(output):
    stats = {}
    for record in output.split("\0"):
        fields = record.split("\t", 2)
        if len(fields) != 3:
            continue
        additions, deletions, path = fields
        if not path:
            continue
        stats[path] = (
            int(additions) if additions.isdigit() else 0,
            int(deletions) if deletions.isdigit() else 0,
        )
    return stats


def _change_status(code):
    if "?" in code or "A" in code:
        return "added"
    if "D" in code:
        return "deleted"
    if "R" in code:
        return "renamed"
    return "modified"


def _untracked_stats(path):
    try:
        if not path.is_file():
            return 0, False, False
        if path.stat().st_size > MAX_UNTRACKED_FILE_BYTES:
            return 0, False, True
        data = path.read_bytes()
    except OSError:
        return 0, False, False
    if b"\0" in data[:8192]:
        return 0, True, False
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return 0, True, False
    return len(text.splitlines()) if text else 0, False, False


def _git_patch_for_untracked(root, path):
    result = _run_git(root, "diff", "--no-ext-diff", "--no-color", "--no-index", "--unified=3", "--", "/dev/null", path)
    if result is not None and result.stdout:
        return result.stdout
    return ""


def _limit_patch(patch):
    encoded = patch.encode("utf-8")
    if len(encoded) <= MAX_PATCH_BYTES:
        return patch, False
    clipped = encoded[:MAX_PATCH_BYTES].decode("utf-8", errors="ignore")
    return clipped + "\n\n[Diff truncated]", True
