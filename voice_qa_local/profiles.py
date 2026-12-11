"""SQLite storage for trusted, same-machine profiles; this is not authentication.

The HTTP server owns loopback/origin checks, JSON parsing and the session cookie.
Pass its opaque cookie value to dispatch_profiles; set a cookie only when the
response has a new session_token. Never include that token in the JSON body.
"""

import hashlib
import json
import re
import secrets
import sqlite3
import time
import unicodedata
from contextlib import closing, contextmanager
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from uuid import uuid4

from study_templates import LABELS, TITLES, describe_practice, generate_practice, grade_practice


_PROFILE_METHODS = {
    "/api/profiles": {"GET", "POST"},
    "/api/profiles/current": {"GET", "POST", "PUT", "DELETE"},
    "/api/profiles/export": {"POST"},
    "/api/profiles/memory": {"GET", "PUT", "DELETE"},
    "/api/profiles/chat": {"GET", "PUT"},
    "/api/profiles/practice": {"GET", "POST"},
    "/api/profiles/practice/answer": {"POST"},
    "/api/profiles/today": {"GET", "POST", "PUT"},
}
PROFILE_PATHS = frozenset(_PROFILE_METHODS)
MAX_REQUEST_BYTES = 8 * 1024 * 1024
SESSION_MAX_AGE = 30 * 24 * 60 * 60
MAX_USERNAME = 64
MAX_NOTES = 8192
_MAX_REVISION = 2**53 - 1
_TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
_PROFILE_ID = re.compile(r"[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")
_CHAT_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")

_SCHEMA = """
-- Future profile-scoped records can reference the immutable profiles.id key.
CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY NOT NULL,
    username TEXT NOT NULL,
    username_key TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS profile_sessions (
    token_hash BLOB PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS profile_sessions_expiry ON profile_sessions(expires_at);
CREATE TABLE IF NOT EXISTS profile_memories (
    profile_id TEXT PRIMARY KEY NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
    notes TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profile_chats (
    profile_id TEXT PRIMARY KEY NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK(revision > 0),
    snapshot TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profile_subnet_practice (
    id TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    cidr TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'subnet',
    result TEXT,
    correct INTEGER CHECK(correct IN (0, 1)),
    CHECK((result IS NULL) = (correct IS NULL))
);
CREATE INDEX IF NOT EXISTS profile_subnet_practice_owner ON profile_subnet_practice(profile_id);
CREATE TABLE IF NOT EXISTS profile_practice_reviews (
    practice_id TEXT PRIMARY KEY NOT NULL REFERENCES profile_subnet_practice(id) ON DELETE CASCADE,
    due_day TEXT NOT NULL,
    done INTEGER NOT NULL CHECK(done IN (0, 1)),
    note TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profile_manual_goals (
    id TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    due_day TEXT NOT NULL,
    done INTEGER NOT NULL CHECK(done IN (0, 1))
);
CREATE INDEX IF NOT EXISTS profile_manual_goal_owner ON profile_manual_goals(profile_id);
"""


@dataclass(frozen=True)
class ProfileResponse:
    status: int
    body: dict
    session_token: str | None = None


class ProfileError(Exception):
    def __init__(self, status, code, message, **extra):
        super().__init__(message)
        self.status = status
        self.body = {"error": code, "message": message, **extra}


def _normalize_username(value):
    if not isinstance(value, str):
        raise ProfileError(400, "invalid_username", "请输入用户名。")
    normalized = unicodedata.normalize("NFKC", value)
    if any(unicodedata.category(ch).startswith("C") for ch in normalized):
        raise ProfileError(400, "invalid_username", "用户名不能含控制字符或不可见格式字符。")
    username = " ".join(normalized.split())
    if not 1 <= len(username) <= MAX_USERNAME:
        raise ProfileError(400, "invalid_username", f"用户名需为 1 至 {MAX_USERNAME} 个字符。")
    return username, unicodedata.normalize("NFKC", username.casefold())


def _token_hash(token):
    if isinstance(token, str) and _TOKEN.fullmatch(token):
        return hashlib.sha256(token.encode("ascii")).digest()
    return None


def _profile_id(value):
    if isinstance(value, str) and _PROFILE_ID.fullmatch(value):
        return value
    raise ProfileError(400, "invalid_profile", "档案编号无效。")


def _empty_chat():
    return {"version": 1, "selectedId": None, "sessions": []}


def _encode_chat(snapshot):
    def invalid():
        return ProfileError(400, "invalid_snapshot", "对话记录格式不正确。")

    if (not isinstance(snapshot, dict) or type(snapshot.get("version")) is not int
            or snapshot["version"] != 1 or not isinstance(snapshot.get("sessions"), list)
            or "selectedId" not in snapshot):
        raise invalid()
    sessions = snapshot["sessions"]
    ids = set()
    for session in sessions:
        if (not isinstance(session, dict) or not isinstance(session.get("id"), str)
                or not _CHAT_ID.fullmatch(session["id"]) or session["id"] in ids
                or not isinstance(session.get("turns"), list)):
            raise invalid()
        ids.add(session["id"])
    selected = snapshot["selectedId"]
    if (ids and (not isinstance(selected, str) or selected not in ids)) or (not ids and selected is not None):
        raise invalid()
    try:
        # Browser string slices can produce lone UTF-16 surrogates. Store them as JSON escapes.
        encoded = json.dumps({"version": 1, "selectedId": selected, "sessions": sessions},
                             ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        raw = encoded.encode("utf-8", errors="backslashreplace")
    except (TypeError, ValueError, RecursionError):
        raise invalid() from None
    if len(raw) > MAX_REQUEST_BYTES:
        raise ProfileError(413, "snapshot_too_large", "对话记录超出本地保存大小上限。")
    return raw.decode("utf-8")


class ProfileStore:
    def __init__(self, db_path, *, project_root=None):
        self.path = Path(db_path).resolve()
        if project_root is not None and not self.path.is_relative_to(Path(project_root).resolve()):
            raise ValueError("Profile database must stay within the configured project directory")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self._connect()) as db:
            db.executescript(_SCHEMA)
        with self._transaction(write=True) as db:
            columns = {row["name"] for row in db.execute("PRAGMA table_info(profile_subnet_practice)")}
            if "kind" not in columns:
                db.execute("ALTER TABLE profile_subnet_practice ADD COLUMN kind TEXT NOT NULL DEFAULT 'subnet'")

    def _connect(self):
        db = sqlite3.connect(self.path, timeout=5, isolation_level=None)
        try:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys = ON")
        except sqlite3.Error:
            db.close()
            raise
        return db

    @contextmanager
    def _transaction(self, *, write=False):
        with closing(self._connect()) as db, db:
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield db

    @staticmethod
    def _current(db, token):
        digest = _token_hash(token)
        if digest is None:
            return None
        row = db.execute("""
            SELECT p.id, p.username FROM profiles p
            JOIN profile_sessions s ON p.id = s.profile_id
            WHERE s.token_hash = ? AND s.expires_at > ?
        """, (digest, int(time.time()))).fetchone()
        return dict(row) if row is not None else None

    @staticmethod
    def _new_session(db, token, profile_id):
        now = int(time.time())
        db.execute("DELETE FROM profile_sessions WHERE expires_at <= ?", (now,))
        previous = _token_hash(token)
        if previous is not None:
            db.execute("DELETE FROM profile_sessions WHERE token_hash = ?", (previous,))
        new_token = secrets.token_urlsafe(32)
        db.execute("INSERT INTO profile_sessions VALUES (?, ?, ?)",
                   (_token_hash(new_token), profile_id, now + SESSION_MAX_AGE))
        return new_token

    def list(self, token=None):
        with self._transaction() as db:
            profiles = [dict(row) for row in db.execute("SELECT id, username FROM profiles ORDER BY username_key, id")]
            return {"profiles": profiles, "current": self._current(db, token)}

    def current(self, token=None):
        with self._transaction() as db:
            return self._current(db, token)

    def create(self, username, token=None):
        username, key = _normalize_username(username)
        profile = {"id": str(uuid4()), "username": username}
        with self._transaction(write=True) as db:
            inserted = db.execute("INSERT INTO profiles VALUES (?, ?, ?) ON CONFLICT(username_key) DO NOTHING",
                                  (profile["id"], username, key))
            if not inserted.rowcount:
                raise ProfileError(409, "username_exists", "此用户名已存在，请从列表选择。")
            new_token = self._new_session(db, token, profile["id"])
        return profile, new_token

    def select(self, profile_id, token=None):
        profile_id = _profile_id(profile_id)
        with self._transaction(write=True) as db:
            row = db.execute("SELECT id, username FROM profiles WHERE id = ?", (profile_id,)).fetchone()
            if row is None:
                raise ProfileError(404, "profile_not_found", "找不到此本地档案。")
            new_token = self._new_session(db, token, profile_id)
        return dict(row), new_token

    def rename(self, token, expected, username):
        expected = _profile_id(expected)
        username, key = _normalize_username(username)
        with self._transaction(write=True) as db:
            profile_id = self._require_current(db, token, expected)
            try:
                db.execute("UPDATE profiles SET username=?, username_key=? WHERE id=?", (username, key, profile_id))
            except sqlite3.IntegrityError:
                raise ProfileError(409, "username_exists", "此用户名已存在。") from None
            return {"id": profile_id, "username": username}

    def delete(self, token, expected, confirmation):
        expected = _profile_id(expected)
        with self._transaction(write=True) as db:
            profile_id = self._require_current(db, token, expected)
            current = db.execute("SELECT username FROM profiles WHERE id=?", (profile_id,)).fetchone()
            if confirmation != current["username"]:
                raise ProfileError(400, "confirmation_mismatch", "输入的名称与当前档案不一致。")
            db.execute("DELETE FROM profiles WHERE id=?", (profile_id,))
        return {"current": None}

    def export(self, token, expected):
        expected = _profile_id(expected)
        with self._transaction() as db:
            profile_id = self._require_current(db, token, expected)
            profile = self._current(db, token)
            chat = db.execute("SELECT snapshot FROM profile_chats WHERE profile_id=?", (profile_id,)).fetchone()
            practice = db.execute("""
                SELECT p.id,p.kind,p.cidr,p.result,r.due_day,r.done,r.note
                FROM profile_subnet_practice p LEFT JOIN profile_practice_reviews r ON p.id=r.practice_id
                WHERE p.profile_id=? ORDER BY p.rowid
            """, (profile_id,))
            goals = db.execute("SELECT id,title,due_day,done FROM profile_manual_goals WHERE profile_id=?",
                               (profile_id,))
            return {"profileId": profile_id, "profile": profile, "memory": self._memory(db, profile_id),
                    "chat": json.loads(chat["snapshot"]) if chat else _empty_chat(),
                    "practice": [self._practice_view(row) | {"due": row["due_day"], "done": bool(row["done"]),
                                                             "note": row["note"]} for row in practice],
                    "goals": [dict(row) for row in goals]}

    def _require_current(self, db, token, expected=None):
        profile = self._current(db, token)
        if profile is None:
            raise ProfileError(409, "profile_required", "请先选择本地档案。")
        if expected is not None and expected != profile["id"]:
            raise ProfileError(409, "profile_changed", "此浏览器已切换档案，请重新读取当前档案。")
        return profile["id"]

    @staticmethod
    def _memory(db, profile_id):
        row = db.execute("SELECT enabled, notes FROM profile_memories WHERE profile_id = ?", (profile_id,)).fetchone()
        return {"profileId": profile_id, "enabled": bool(row["enabled"]) if row else False,
                "notes": row["notes"] if row else ""}

    def get_memory(self, token):
        with self._transaction() as db:
            return self._memory(db, self._require_current(db, token))

    def save_memory(self, token, expected, enabled, notes):
        expected = _profile_id(expected)
        if (type(enabled) is not bool or not isinstance(notes, str) or len(notes) > MAX_NOTES
                or "\x00" in notes or any(0xD800 <= ord(ch) <= 0xDFFF for ch in notes)):
            raise ProfileError(400, "invalid_memory", f"记忆笔记格式不正确，最多 {MAX_NOTES} 个字符。")
        with self._transaction(write=True) as db:
            profile_id = self._require_current(db, token, expected)
            db.execute("""
                INSERT INTO profile_memories VALUES (?, ?, ?)
                ON CONFLICT(profile_id) DO UPDATE SET enabled = excluded.enabled, notes = excluded.notes
            """, (profile_id, int(enabled), notes))
        return {"profileId": profile_id, "enabled": enabled, "notes": notes}

    def clear_memory(self, token, expected):
        expected = _profile_id(expected)
        with self._transaction(write=True) as db:
            profile_id = self._require_current(db, token, expected)
            db.execute("UPDATE profile_memories SET notes = '' WHERE profile_id = ?", (profile_id,))
            return self._memory(db, profile_id)

    def get_chat(self, token):
        with self._transaction() as db:
            profile_id = self._require_current(db, token)
            row = db.execute("SELECT revision, snapshot FROM profile_chats WHERE profile_id = ?", (profile_id,)).fetchone()
            return {"profileId": profile_id, "revision": row["revision"] if row else 0,
                    "snapshot": json.loads(row["snapshot"]) if row else _empty_chat()}

    def save_chat(self, token, expected, revision, snapshot):
        expected = _profile_id(expected)
        if type(revision) is not int or not 0 <= revision < _MAX_REVISION:
            raise ProfileError(400, "invalid_revision", "对话记录版本无效。")
        encoded = _encode_chat(snapshot)
        with self._transaction(write=True) as db:
            profile_id = self._require_current(db, token, expected)
            row = db.execute("SELECT revision FROM profile_chats WHERE profile_id = ?", (profile_id,)).fetchone()
            actual = row["revision"] if row else 0
            if revision != actual:
                raise ProfileError(409, "revision_conflict", "另一页面已更新对话记录；未覆盖已保存的记录。",
                                   revision=actual)
            db.execute("""
                INSERT INTO profile_chats VALUES (?, ?, ?)
                ON CONFLICT(profile_id) DO UPDATE SET revision = excluded.revision, snapshot = excluded.snapshot
            """, (profile_id, actual + 1, encoded))
        return {"profileId": profile_id, "revision": actual + 1, "snapshot": json.loads(encoded)}


    @staticmethod
    def _practice_view(row):
        if row is None:
            return None
        kind = row["kind"]
        return {"id": row["id"], "cidr": row["cidr"], "kind": kind, "title": TITLES[kind],
                "question": describe_practice(kind, row["cidr"]), "fields": LABELS[kind],
                "result": json.loads(row["result"]) if row["result"] else None}

    @staticmethod
    def _latest_practice(db, profile_id):
        return db.execute("""
            SELECT id, cidr, kind, result FROM profile_subnet_practice
            WHERE profile_id = ? ORDER BY rowid DESC LIMIT 1
        """, (profile_id,)).fetchone()

    def get_practice(self, token):
        with self._transaction() as db:
            profile_id = self._require_current(db, token)
            current = self._latest_practice(db, profile_id)
            wrong = db.execute("""
                SELECT p.id, p.cidr, p.kind, p.result, r.due_day, r.done, r.note
                FROM profile_subnet_practice p LEFT JOIN profile_practice_reviews r ON r.practice_id = p.id
                WHERE p.profile_id = ? AND p.correct = 0 ORDER BY p.rowid DESC LIMIT 50
            """, (profile_id,)).fetchall()
            return {"profileId": profile_id, "current": self._practice_view(current),
                    "wrong": [self._practice_view(row) | {"review": {
                        "due": row["due_day"] or date.today().isoformat(), "done": bool(row["done"]),
                        "note": row["note"] or "",
                    }} for row in wrong]}

    def start_practice(self, token, expected, previous_id, kind=None):
        expected = _profile_id(expected)
        if kind is not None and (not isinstance(kind, str) or kind not in LABELS):
            raise ProfileError(400, "invalid_practice_kind", "请选择有效题型。")
        if previous_id is not None:
            previous_id = _profile_id(previous_id)
        with self._transaction(write=True) as db:
            profile_id = self._require_current(db, token, expected)
            latest = self._latest_practice(db, profile_id)
            latest_id = latest["id"] if latest else None
            if previous_id is not None and not db.execute("""
                SELECT 1 FROM profile_subnet_practice WHERE id = ? AND profile_id = ? AND result IS NOT NULL
            """, (previous_id, profile_id)).fetchone():
                raise ProfileError(404, "practice_not_found", "找不到此档案已提交的练习。")
            # Retried starts and tabs with an older view reuse the latest question.
            if latest_id != previous_id or (latest is not None and latest["result"] is None):
                return {"profileId": profile_id, "current": self._practice_view(latest)}
            kind = kind or (latest["kind"] if latest else "subnet")
            previous = latest["cidr"] if latest and latest["kind"] == kind else None
            id_, cidr = str(uuid4()), generate_practice(kind, previous)
            db.execute("INSERT INTO profile_subnet_practice (id, profile_id, cidr, kind) VALUES (?, ?, ?, ?)",
                       (id_, profile_id, cidr, kind))
            return {"profileId": profile_id, "current": self._practice_view(
                {"id": id_, "cidr": cidr, "kind": kind, "result": None})}

    def submit_practice(self, token, expected, exercise_id, answers):
        expected = _profile_id(expected)
        exercise_id = _profile_id(exercise_id)
        with self._transaction(write=True) as db:
            profile_id = self._require_current(db, token, expected)
            row = db.execute("""
                SELECT id, cidr, kind, result FROM profile_subnet_practice WHERE id = ? AND profile_id = ?
            """, (exercise_id, profile_id)).fetchone()
            if row is None:
                raise ProfileError(404, "practice_not_found", "找不到此档案的练习。")
            current = self._practice_view(row)
            if current["result"] is None:
                try:
                    result = grade_practice(row["kind"], row["cidr"], answers)
                except ValueError as error:
                    raise ProfileError(400, "invalid_answer", str(error)) from None
                db.execute("UPDATE profile_subnet_practice SET result = ?, correct = ? WHERE id = ? AND profile_id = ?",
                           (json.dumps(result, ensure_ascii=False), int(result["correct"]), exercise_id, profile_id))
                if not result["correct"]:
                    db.execute("INSERT INTO profile_practice_reviews VALUES (?, ?, 0, '')",
                               (exercise_id, date.today().isoformat()))
                current["result"] = result
            return {"profileId": profile_id, "current": current}

    def get_today(self, token):
        today = date.today().isoformat()
        with self._transaction() as db:
            profile_id = self._require_current(db, token)
            pending = db.execute("""
                SELECT id, cidr, kind, result FROM profile_subnet_practice WHERE profile_id = ? AND result IS NULL
                ORDER BY rowid DESC LIMIT 1
            """, (profile_id,)).fetchone()
            reviews = db.execute("""
                SELECT p.id, p.cidr, p.kind, p.result, r.note, COALESCE(r.due_day, ?) AS due
                FROM profile_subnet_practice p LEFT JOIN profile_practice_reviews r ON r.practice_id=p.id
                WHERE p.profile_id=? AND p.correct=0 AND COALESCE(r.done, 0)=0
                      AND COALESCE(r.due_day, ?)<=?
                ORDER BY due, p.rowid DESC LIMIT 50
            """, (today, profile_id, today, today)).fetchall()
            goals = db.execute("""
                SELECT id, title, due_day AS due, done FROM profile_manual_goals
                WHERE profile_id=? AND due_day<=? ORDER BY done, due_day, rowid DESC LIMIT 50
            """, (profile_id, today)).fetchall()
            return {"profileId": profile_id, "today": today, "pending": self._practice_view(pending),
                    "reviews": [self._practice_view(row) | {"note": row["note"], "due": row["due"]} for row in reviews],
                    "goals": [dict(row) for row in goals]}

    def add_goal(self, token, expected, goal_id, title):
        expected, goal_id = _profile_id(expected), _profile_id(goal_id)
        if not isinstance(title, str) or not 1 <= len(title.strip()) <= 160 or any(unicodedata.category(ch) in {"Cc", "Cs"} for ch in title):
            raise ProfileError(400, "invalid_goal", "目标应为 1 至 160 个字符。")
        with self._transaction(write=True) as db:
            profile_id = self._require_current(db, token, expected)
            db.execute("""
                INSERT INTO profile_manual_goals VALUES(?, ?, ?, ?, 0) ON CONFLICT(id) DO NOTHING
            """, (goal_id, profile_id, title.strip(), date.today().isoformat()))
            if not db.execute("SELECT 1 FROM profile_manual_goals WHERE id=? AND profile_id=?",
                              (goal_id, profile_id)).fetchone():
                raise ProfileError(404, "task_not_found", "找不到此档案的任务。")
        return self.get_today(token)

    def update_task(self, token, expected, task_id, kind, action, note=None):
        expected, task_id = _profile_id(expected), _profile_id(task_id)
        if kind not in ("review", "goal") or action not in ("complete", "reopen", "tomorrow", "note"):
            raise ProfileError(400, "invalid_task", "任务操作无效。")
        if action == "note" and (kind != "review" or not isinstance(note, str) or len(note) > 600 or any(ch == "\x00" or unicodedata.category(ch) == "Cs" for ch in note)):
            raise ProfileError(400, "invalid_note", "错因笔记最多 600 个字符。")
        today = date.today()
        with self._transaction(write=True) as db:
            profile_id = self._require_current(db, token, expected)
            if kind == "review":
                row = db.execute("""
                    SELECT r.practice_id AS id, r.due_day, r.done, r.note
                    FROM profile_subnet_practice p LEFT JOIN profile_practice_reviews r ON r.practice_id=p.id
                    WHERE p.id=? AND p.profile_id=? AND p.correct=0
                """, (task_id, profile_id)).fetchone()
            else:
                row = db.execute("SELECT * FROM profile_manual_goals WHERE id=? AND profile_id=?",
                                 (task_id, profile_id)).fetchone()
            if row is None:
                raise ProfileError(404, "task_not_found", "找不到此档案的任务。")
            due, done = row["due_day"] or today.isoformat(), int(bool(row["done"]))
            if action == "tomorrow":
                due, done = (today+timedelta(days=1)).isoformat(), 0
            elif action in ("complete", "reopen"):
                done = int(action == "complete")
                if not done:
                    due = today.isoformat()
            if kind == "review":
                saved_note = note if action == "note" else (row["note"] or "")
                db.execute("""
                    INSERT INTO profile_practice_reviews VALUES(?, ?, ?, ?)
                    ON CONFLICT(practice_id) DO UPDATE SET
                        due_day=excluded.due_day, done=excluded.done, note=excluded.note
                """, (task_id, due, done, saved_note))
            else:
                db.execute("UPDATE profile_manual_goals SET due_day=?, done=? WHERE id=? AND profile_id=?",
                           (due, done, task_id, profile_id))
        return self.get_today(token)


def dispatch_profiles(store, method, path, *, token=None, body=None):
    """Dispatch one decoded JSON request, or return None for non-profile paths."""
    if path not in PROFILE_PATHS:
        return None
    try:
        if method not in _PROFILE_METHODS[path]:
            raise ProfileError(405, "method_not_allowed", "档案接口不支持此请求方法。")
        if method in {"POST", "PUT", "DELETE"} and not isinstance(body, dict):
            raise ProfileError(400, "invalid_request", "档案接口需要 JSON 对象。")
        if path == "/api/profiles":
            if method == "GET":
                return ProfileResponse(200, store.list(token))
            if method == "POST":
                profile, new_token = store.create(body.get("username"), token)
                return ProfileResponse(201, {"current": profile}, new_token)
        elif path == "/api/profiles/current":
            if method == "GET":
                return ProfileResponse(200, {"current": store.current(token)})
            if method == "POST":
                profile, new_token = store.select(body.get("profileId"), token)
                return ProfileResponse(200, {"current": profile}, new_token)
            if method == "PUT":
                current = store.rename(token, body.get("profileId"), body.get("username"))
                return ProfileResponse(200, {"current": current})
            return ProfileResponse(200, store.delete(token, body.get("profileId"), body.get("confirmation")))
        elif path == "/api/profiles/export":
            return ProfileResponse(200, store.export(token, body.get("profileId")))
        elif path == "/api/profiles/memory":
            if method == "GET":
                return ProfileResponse(200, store.get_memory(token))
            if method == "PUT":
                return ProfileResponse(200, store.save_memory(token, body.get("profileId"),
                                                              body.get("enabled"), body.get("notes")))
            if method == "DELETE":
                return ProfileResponse(200, store.clear_memory(token, body.get("profileId")))
        elif path == "/api/profiles/chat":
            if method == "GET":
                return ProfileResponse(200, store.get_chat(token))
            if method == "PUT":
                return ProfileResponse(200, store.save_chat(token, body.get("profileId"),
                                                            body.get("revision"), body.get("snapshot")))
        elif path == "/api/profiles/practice":
            if method == "GET":
                return ProfileResponse(200, store.get_practice(token))
            return ProfileResponse(200, store.start_practice(token, body.get("profileId"),
                                                                 body.get("previousId"), body.get("kind")))
        elif path == "/api/profiles/practice/answer":
            return ProfileResponse(200, store.submit_practice(token, body.get("profileId"),
                                                               body.get("exerciseId"), body.get("answers")))
        elif path == "/api/profiles/today":
            if method == "GET":
                return ProfileResponse(200, store.get_today(token))
            if method == "POST":
                return ProfileResponse(200, store.add_goal(token, body.get("profileId"),
                                                           body.get("taskId"), body.get("title")))
            return ProfileResponse(200, store.update_task(token, body.get("profileId"), body.get("taskId"),
                                                           body.get("kind"), body.get("action"), body.get("note")))
        raise ProfileError(405, "method_not_allowed", "档案接口不支持此请求方法。")
    except ProfileError as error:
        return ProfileResponse(error.status, error.body)
    except (sqlite3.Error, OSError, json.JSONDecodeError, RecursionError):
        return ProfileResponse(503, {"error": "profiles_unavailable", "message": "暂时无法访问本地档案数据库。"})
