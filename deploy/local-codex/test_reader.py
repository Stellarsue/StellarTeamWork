"""Synthetic fixtures only. Never load the developer's Codex data during unit tests."""
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest

from reader import Reader, STATE, HISTORY, SETTINGS, SETTINGS_JSON


class LocalReaderTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.reader = Reader(self.root)
        for dbname, schema in [
            (STATE, """
                CREATE TABLE projects(id, name, position);
                CREATE TABLE project_roots(project_id, path, position);
                INSERT INTO projects VALUES ('a', 'Alpha', 1), ('b', 'Beta', 2), ('c', 'Empty', 3);
                INSERT INTO project_roots VALUES ('a', '/projects/a', 1), ('b', '/projects/a/sub', 1);
                CREATE TABLE threads(id, cwd, project_id, archived, source, thread_source,
                    attached_thread_parent_id, title DEFAULT 'Title', name, model, git_branch,
                    updated_at, updated_at_ms, recency_at_ms);
                INSERT INTO threads (id,cwd,project_id,archived,source,thread_source) VALUES
                  ('one','/projects/a/sub/src',NULL,0,'vscode','user'),
                  ('two','/projects/alpha',NULL,0,'cli',NULL),
                  ('three','/projects/a/sub',NULL,1,'vscode','user'),
                  ('four','/projects/a',NULL,0,'vscode','user'),
                  ('five','/projects/a','b',0,'vscode','user'),
                  ('child','/projects/a',NULL,0,'vscode','subagent'),
                  ('guardian','/projects/a',NULL,0,'internal',NULL);
            """),
            (SETTINGS, "CREATE TABLE settings(key,value);"),
            (HISTORY, "CREATE TABLE thread_items(thread_id, item_type, rollout_ordinal, item_json, created_at_ms);"),
        ]:
            db = sqlite3.connect(self.root / dbname)
            db.executescript(schema)
            if dbname == SETTINGS:
                settings = {
                    'app-server-project-id-by-legacy-project-id-by-host': {'host': {'old': 'a'}},
                    'thread-project-assignments': {'three': {'projectKind': 'local', 'projectId': 'old'}},
                    'projectless-thread-ids': ['four'],
                }
                db.executemany("INSERT INTO settings VALUES(?,?)",
                               [(k, json.dumps(v)) for k, v in settings.items()])
            if dbname == HISTORY:
                messages = [
                    ('one', 'userMessage', {'content': [{'type': 'text', 'text': '<img src=/>'},
                                                        {'type': 'image', 'text': 'attachment'}]}),
                    ('one', 'reasoning', {'text': 'private'}),
                    ('one', 'commandExecution', {'text': 'private'}),
                    ('one', 'agentMessage', {'text': 'Progress', 'phase': 'commentary'}),
                    ('one', 'agentMessage', {'text': 'private', 'phase': 'unknown'}),
                    ('one', 'agentMessage', {'text': 'Answer', 'phase': 'final_answer'}),
                    ('child', 'agentMessage', {'text': 'private'}),
                ]
                db.executemany("INSERT INTO thread_items VALUES(?,?,?,?,?)", [
                    (tid, kind, i, json.dumps(dict(type=kind, **payload)), 1000 + i)
                    for i, (tid, kind, payload) in reversed(list(enumerate(messages)))
                ])
            db.commit()
            db.close()

    def test_project_mapping_and_source_allowlist(self):
        result = self.reader.index()
        self.assertEqual(len(result['projects']), 3)
        self.assertEqual({t['id']: t['project'] for t in result['threads']},
                         {'one': 'b', 'two': None, 'three': 'a', 'four': None, 'five': 'b'})
        self.assertEqual([t['id'] for t in result['threads'] if t['archived']], ['three'])

    def test_messages_and_search(self):
        rows = self.reader.thread('one')['messages']
        self.assertEqual([m['text'] for m in rows], ['<img src=/>', 'Progress', 'Answer'])
        self.assertEqual(self.reader.search('ANsWer')['ids'], ['one'])
        self.assertEqual(self.reader.search('progress')['ids'], [])
        self.assertEqual(self.reader.search('progress', True)['ids'], ['one'])
        for term in ['private', 'attachment']:
            self.assertEqual(self.reader.search(term, True)['ids'], [])

    def test_json_global_settings_fallback(self):
        (self.root / SETTINGS).unlink()
        (self.root / SETTINGS_JSON).write_text(json.dumps({
            'app-server-project-id-by-legacy-project-id-by-host': {'host': {'old': 'a'}},
            'thread-project-assignments': {'three': {'projectKind': 'local', 'projectId': 'old'}},
            'projectless-thread-ids': ['four'],
        }))
        result = self.reader.index()
        self.assertEqual({t['id']: t['project'] for t in result['threads']},
                         {'one': 'b', 'two': None, 'three': 'a', 'four': None, 'five': 'b'})

    def test_malformed_message_items_do_not_break_transcript(self):
        db = sqlite3.connect(self.root / HISTORY)
        db.executemany("INSERT INTO thread_items VALUES(?,?,?,?,?)", [
            ('one', 'userMessage', 20, '{broken', 2000),
            ('one', 'userMessage', 21, json.dumps({
                'type': 'userMessage', 'content': {'text': 'object text'},
            }), 2001),
            ('one', 'userMessage', 22, json.dumps({
                'type': 'userMessage', 'content': 'plain text',
            }), 2002),
            ('one', 'userMessage', 23, json.dumps({
                'type': 'userMessage', 'content': [None, {'type': 'text', 'text': 'safe'}],
            }), 2003),
        ])
        db.commit()
        db.close()

        rows = self.reader.thread('one')['messages']
        self.assertEqual(rows[-3]['text'], 'object text')
        self.assertEqual(rows[-2]['text'], 'plain text')
        self.assertEqual(rows[-1]['text'], 'safe')

    def test_invalid_threads_and_read_only_mode(self):
        for tid in ['child', 'guardian', 'bogus', "' OR 1=1 --"]:
            with self.assertRaises(KeyError):
                self.reader.thread(tid)
        with self.reader.connect(STATE) as db:
            with self.assertRaises(sqlite3.OperationalError):
                db.execute("DELETE FROM threads")

    def test_changes_reads_current_git_worktree(self):
        project = self.root / 'project'
        project.mkdir()
        git_env = {key: value for key, value in os.environ.items() if not key.startswith('GIT_CONFIG_')}

        def git(*args):
            subprocess.run(['git', *args], cwd=project, env=git_env, check=True,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        git('init', '-q')
        (project / 'main.py').write_text('one\ntwo\n')
        git('add', '.')
        subprocess.run(
            ['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'base'],
            cwd=project, env=git_env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        (project / 'main.py').write_text('one\nchanged\n')
        (project / 'new.py').write_text('new\nline\n')
        db = sqlite3.connect(self.root / STATE)
        db.execute('UPDATE threads SET cwd = ? WHERE id = ?', (str(project), 'one'))
        db.commit()
        db.close()

        result = self.reader.changes('one')

        self.assertEqual([file['path'] for file in result['files']], ['main.py', 'new.py'])
        self.assertEqual((result['additions'], result['deletions']), (3, 1))
        self.assertIn('+changed', result['files'][0]['patch'])
        self.assertIn('+new', result['files'][1]['patch'])


if __name__ == '__main__':
    unittest.main()
