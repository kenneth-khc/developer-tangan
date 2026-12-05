"""SQLite temporary store for the /api pipeline (ported from the old Ollama backend).

Scraped documents, chunks and analysis runs are scoped to an analysis id and purged after
SESSION_TTL_HOURS. Static app data (seed/static.json), the SerpAPI cache and the LLM cache live here too.
Queries are tiny, so a single connection guarded by a lock is enough.
"""

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS static_data (key TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS analyses (
    id TEXT PRIMARY KEY, status TEXT NOT NULL, stage TEXT, warnings TEXT NOT NULL DEFAULT '[]',
    result TEXT, error TEXT, created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, source TEXT NOT NULL, kind TEXT,
    url TEXT, title TEXT, text TEXT NOT NULL, created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS chunks (
    session_id TEXT NOT NULL, id TEXT NOT NULL, doc_id INTEGER NOT NULL, source TEXT NOT NULL,
    url TEXT, title TEXT, text TEXT NOT NULL, created_at REAL NOT NULL, kind TEXT NOT NULL DEFAULT 'page',
    PRIMARY KEY (session_id, id)
);
CREATE TABLE IF NOT EXISTS job_cache (key TEXT PRIMARY KEY, fetched_at REAL NOT NULL, payload TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS documents_session ON documents(session_id);
CREATE TABLE IF NOT EXISTS llm_cache (key TEXT PRIMARY KEY, created_at REAL NOT NULL, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, password_hash TEXT NOT NULL, created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_tokens (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at REAL NOT NULL, expires_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS user_links (
    user_id TEXT NOT NULL, url TEXT NOT NULL, platform TEXT NOT NULL, added_at REAL NOT NULL,
    last_used_at REAL NOT NULL, PRIMARY KEY (user_id, url)
);
CREATE TABLE IF NOT EXISTS market (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS supply (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL);
"""


class Database:
    def __init__(self, path: Path | str):
        if str(path) != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock:
            self._conn.executescript(SCHEMA)
            columns = {row[1] for row in self._conn.execute("PRAGMA table_info(chunks)")}
            if "kind" not in columns:  # databases created before chunks recorded their document kind
                self._conn.execute("ALTER TABLE chunks ADD COLUMN kind TEXT NOT NULL DEFAULT 'page'")

    def execute(self, sql: str, params: tuple | dict = ()) -> sqlite3.Cursor:
        with self._lock, self._conn:
            return self._conn.execute(sql, params)

    def query(self, sql: str, params: tuple | dict = ()) -> list[sqlite3.Row]:
        with self._lock:
            return self._conn.execute(sql, params).fetchall()

    def close(self) -> None:
        self._conn.close()

    # Static data
    def set_static(self, key: str, value: Any) -> None:
        self.execute("INSERT OR REPLACE INTO static_data (key, json) VALUES (?, ?)", (key, json.dumps(value)))

    def get_static(self, key: str) -> Any:
        rows = self.query("SELECT json FROM static_data WHERE key = ?", (key,))
        return json.loads(rows[0]["json"]) if rows else None

    def all_static(self) -> dict[str, Any]:
        return {row["key"]: json.loads(row["json"]) for row in self.query("SELECT key, json FROM static_data")}

    # Analyses
    def create_analysis(self, analysis_id: str) -> None:
        self.execute(
            "INSERT INTO analyses (id, status, created_at) VALUES (?, 'queued', ?)", (analysis_id, time.time())
        )

    def update_analysis(self, analysis_id: str, **fields: Any) -> None:
        for key in ("warnings", "result"):
            if key in fields and fields[key] is not None:
                fields[key] = json.dumps(fields[key])
        assignments = ", ".join(f"{key} = :{key}" for key in fields)
        self.execute(f"UPDATE analyses SET {assignments} WHERE id = :id", {**fields, "id": analysis_id})

    def get_analysis(self, analysis_id: str) -> dict[str, Any] | None:
        rows = self.query("SELECT * FROM analyses WHERE id = ?", (analysis_id,))
        if not rows:
            return None
        row = dict(rows[0])
        row["warnings"] = json.loads(row["warnings"] or "[]")
        row["result"] = json.loads(row["result"]) if row["result"] else None
        return row

    # Documents and chunks
    def add_document(self, session_id: str, source: str, kind: str, url: str, title: str, text: str) -> int:
        cursor = self.execute(
            "INSERT INTO documents (session_id, source, kind, url, title, text, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (session_id, source, kind, url, title, text, time.time()),
        )
        return int(cursor.lastrowid)

    def add_chunks(self, session_id: str, chunks: list[dict[str, Any]]) -> None:
        now = time.time()
        with self._lock, self._conn:
            self._conn.executemany(
                "INSERT INTO chunks (session_id, id, doc_id, source, url, title, text, created_at, kind) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    (session_id, c["id"], c["doc_id"], c["source"], c["url"], c["title"], c["text"], now, c["kind"])
                    for c in chunks
                ],
            )

    def get_chunks(self, session_id: str) -> list[dict[str, Any]]:
        return [dict(row) for row in self.query("SELECT * FROM chunks WHERE session_id = ?", (session_id,))]

    # Job cache
    def get_job_cache(self, key: str, max_age_seconds: float) -> Any:
        rows = self.query("SELECT fetched_at, payload FROM job_cache WHERE key = ?", (key,))
        if rows and time.time() - rows[0]["fetched_at"] < max_age_seconds:
            return json.loads(rows[0]["payload"])
        return None

    def set_job_cache(self, key: str, payload: Any) -> None:
        self.execute(
            "INSERT OR REPLACE INTO job_cache (key, fetched_at, payload) VALUES (?, ?, ?)",
            (key, time.time(), json.dumps(payload)),
        )

    def recent_job_cache(self, max_age_seconds: float) -> list[Any]:
        rows = self.query("SELECT payload FROM job_cache WHERE fetched_at > ?", (time.time() - max_age_seconds,))
        return [json.loads(row["payload"]) for row in rows]

    # Explore-map snapshots (latest only): live demand (market) and talent supply
    def get_market(self) -> dict | None:
        rows = self.query("SELECT payload FROM market WHERE id = 1")
        return json.loads(rows[0]["payload"]) if rows else None

    def set_market(self, snapshot: dict) -> None:
        self.execute("INSERT OR REPLACE INTO market (id, payload) VALUES (1, ?)", (json.dumps(snapshot),))

    def get_supply(self) -> dict | None:
        rows = self.query("SELECT payload FROM supply WHERE id = 1")
        return json.loads(rows[0]["payload"]) if rows else None

    def set_supply(self, snapshot: dict) -> None:
        self.execute("INSERT OR REPLACE INTO supply (id, payload) VALUES (1, ?)", (json.dumps(snapshot),))

    # LLM response cache
    def get_llm_cache(self, key: str, max_age_seconds: float) -> Any:
        rows = self.query("SELECT created_at, payload FROM llm_cache WHERE key = ?", (key,))
        if rows and time.time() - rows[0]["created_at"] < max_age_seconds:
            return json.loads(rows[0]["payload"])
        return None

    def set_llm_cache(self, key: str, payload: Any) -> None:
        self.execute(
            "INSERT OR REPLACE INTO llm_cache (key, created_at, payload) VALUES (?, ?, ?)",
            (key, time.time(), json.dumps(payload)),
        )

    # Accounts (app/auth.py). All account SQL is here, so moving accounts to a hosted database (to outlive Render
    # restarts) only changes this block. Users and links are not purged by SESSION_TTL_HOURS; tokens expire.
    def create_user(self, user_id: str, email: str, name: str | None, password_hash: str) -> bool:
        """False when the email is already taken."""
        try:
            self.execute(
                "INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
                (user_id, email, name, password_hash, time.time()),
            )
        except sqlite3.IntegrityError:
            return False
        return True

    def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        rows = self.query("SELECT * FROM users WHERE email = ?", (email,))
        return dict(rows[0]) if rows else None

    def add_token(self, token_hash: str, user_id: str, ttl_hours: float) -> None:
        now = time.time()
        self.execute(
            "INSERT INTO auth_tokens (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
            (token_hash, user_id, now, now + ttl_hours * 3600),
        )

    def user_for_token(self, token_hash: str) -> dict[str, Any] | None:
        rows = self.query(
            "SELECT users.* FROM auth_tokens JOIN users ON users.id = auth_tokens.user_id "
            "WHERE auth_tokens.token_hash = ? AND auth_tokens.expires_at > ?",
            (token_hash, time.time()),
        )
        return dict(rows[0]) if rows else None

    def delete_token(self, token_hash: str) -> None:
        self.execute("DELETE FROM auth_tokens WHERE token_hash = ?", (token_hash,))

    def get_links(self, user_id: str) -> list[dict[str, Any]]:
        rows = self.query(
            "SELECT url, platform, added_at, last_used_at FROM user_links WHERE user_id = ? "
            "ORDER BY last_used_at DESC, added_at DESC",
            (user_id,),
        )
        return [dict(row) for row in rows]

    def replace_links(self, user_id: str, links: list[tuple[str, str]]) -> None:
        """links: (url, platform) pairs, first = most recent. Keeps added_at for links that were already saved."""
        now = time.time()
        with self._lock, self._conn:
            added = dict(self._conn.execute("SELECT url, added_at FROM user_links WHERE user_id = ?", (user_id,)))
            self._conn.execute("DELETE FROM user_links WHERE user_id = ?", (user_id,))
            self._conn.executemany(
                "INSERT INTO user_links (user_id, url, platform, added_at, last_used_at) VALUES (?, ?, ?, ?, ?)",
                [(user_id, url, platform, added.get(url, now), now - i * 1e-3) for i, (url, platform) in
                 enumerate(links)],
            )

    def touch_links(self, user_id: str, links: list[tuple[str, str]], keep: int) -> None:
        """Add or refresh links the user just used, then keep only the `keep` most recently used."""
        now = time.time()
        with self._lock, self._conn:
            self._conn.executemany(
                "INSERT INTO user_links (user_id, url, platform, added_at, last_used_at) VALUES (?, ?, ?, ?, ?) "
                "ON CONFLICT (user_id, url) DO UPDATE SET last_used_at = excluded.last_used_at",
                [(user_id, url, platform, now, now - i * 1e-3) for i, (url, platform) in enumerate(links)],
            )
            self._conn.execute(
                "DELETE FROM user_links WHERE user_id = ? AND url NOT IN (SELECT url FROM user_links "
                "WHERE user_id = ? ORDER BY last_used_at DESC, added_at DESC LIMIT ?)",
                (user_id, user_id, keep),
            )

    def purge_expired(self, ttl_hours: float) -> None:
        cutoff = time.time() - ttl_hours * 3600
        for table in ("analyses", "documents", "chunks", "llm_cache"):
            self.execute(f"DELETE FROM {table} WHERE created_at < ?", (cutoff,))
        self.execute("DELETE FROM auth_tokens WHERE expires_at < ?", (time.time(),))
