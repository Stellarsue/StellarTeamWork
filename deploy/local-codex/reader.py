"""Read the local Codex desktop index without opening any project files."""
from contextlib import closing, contextmanager
import json
from pathlib import Path
import sqlite3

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
