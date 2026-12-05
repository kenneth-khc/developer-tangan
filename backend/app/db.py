"""SQLite temporary store.

Scraped documents, chunks and analysis runs are scoped to an analysis id and purged after
SESSION_TTL_HOURS. Static app data (formerly frontend/data.js) and the SerpAPI cache live here too.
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
CREATE TABLE IF NOT EXISTS market (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS supply (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS llm_cache (key TEXT PRIMARY KEY, created_at REAL NOT NULL, payload TEXT NOT NULL);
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

    # Explore-map market snapshot (latest only)
    def get_market(self) -> dict | None:
        rows = self.query("SELECT payload FROM market WHERE id = 1")
        return json.loads(rows[0]["payload"]) if rows else None

    def set_market(self, snapshot: dict) -> None:
        self.execute("INSERT OR REPLACE INTO market (id, payload) VALUES (1, ?)", (json.dumps(snapshot),))

    # Explore-map talent supply snapshot (latest only)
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

    def purge_expired(self, ttl_hours: float) -> None:
        cutoff = time.time() - ttl_hours * 3600
        for table in ("analyses", "documents", "chunks", "llm_cache"):
            self.execute(f"DELETE FROM {table} WHERE created_at < ?", (cutoff,))
