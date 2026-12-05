import json
import sqlite3

from app.db import Database
from app.pipeline import code_snippet, diverse_top
from app.rag.bm25 import tokenize
from app.rag.chunker import Chunk, chunk_document
from app.scrapers.code import notebook_code, select_files


def blob(path, size=1000):
    return {"path": path, "type": "blob", "size": size}


def test_select_files_reads_own_code_and_skips_the_rest():
    tree = [
        blob("README.md"),
        blob("pyproject.toml"),
        blob(".github/workflows/ci.yml"),
        blob("src/__main__.py"),
        blob("src/semantic.py", 6000),
        blob("src/index.py"),
        blob("tests/test_index.py"),
        blob("uv.lock", 50_000),
        blob("node_modules/react/index.js"),
        blob("frontend/dist/app.min.js"),
        blob("data/corpus.py", 900_000),  # too big: data or generated
        {"path": "vendor-sub", "type": "commit"},  # git submodule: never a blob
        blob("llm_sdk/llm_sdk/pyproject.toml"),  # provided SDK with its own package manifest
        blob("llm_sdk/llm_sdk/llm_sdk/__init__.py"),
        blob("backend/pyproject.toml"),  # a monorepo package of your own is kept
        blob("backend/src/api.py"),
    ]
    files = select_files(tree)
    assert files.readme == "README.md"
    assert files.manifests == ["pyproject.toml", "backend/pyproject.toml", ".github/workflows/ci.yml"]
    assert set(files.sources) == {"src/__main__.py", "src/semantic.py", "src/index.py", "backend/src/api.py"}
    assert files.sources[0] == "src/__main__.py"  # entry point first
    assert files.tests == 1 and files.languages == {"Python": 6}  # the big data file counts, unread
    assert files.skipped_provided == ["llm_sdk"]


def test_select_files_respects_the_size_budget():
    tree = [blob(f"src/module_{i}.py", 12_000) for i in range(10)]
    assert len(select_files(tree).sources) == 7  # 80k chars per repo at 12k per file


def test_notebook_code_keeps_only_code_cells():
    nb = {"cells": [{"cell_type": "markdown", "source": ["# Title"]}, {"cell_type": "code", "source": ["x = 1"]}]}
    assert notebook_code(json.dumps(nb)) == "x = 1"


def test_code_chunks_keep_lines_and_link_to_them():
    text = "\n".join(f"line {i}" for i in range(1, 31))
    chunks = chunk_document(7, "GitHub", "https://github.com/u/r/blob/main/a.py", "r/a.py", text, 1, "code")
    assert [c.url.rsplit("#", 1)[1] for c in chunks] == ["L1-L20", "L17-L30"]
    assert chunks[0].text.startswith("[GitHub code] r/a.py (lines 1-20):\nline 1\nline 2")
    assert all(c.kind == "code" for c in chunks)


def test_diverse_top_limits_chunks_per_document():
    ranked = [(Chunk(f"c{i}", doc, "GitHub", "", "t", "x"), 10 - i) for i, doc in enumerate([1, 1, 1, 1, 2, 3, 4])]
    assert [c.id for c in diverse_top(ranked, k=5)] == ["c0", "c1", "c4", "c5", "c6"]


def test_diverse_top_reserves_slots_for_code():
    """README and resume chunks rank first on keyword density; the code that proves them still gets in."""
    kinds = ["repo", "repo", "resume", "repo", "page", "code", "code", "config", "code"]
    ranked = [(Chunk(f"c{i}", i, "GitHub", "", "t", "x", kind), 10 - i) for i, kind in enumerate(kinds)]
    picked = diverse_top(ranked, k=6, code_slots=3)
    assert [c.id for c in picked] == ["c0", "c1", "c2", "c5", "c6", "c7"]  # 3 prose + 3 code, in rank order
    only_prose = [(Chunk(f"p{i}", i, "GitHub", "", "t", "x", "repo"), 1) for i in range(8)]
    assert len(diverse_top(only_prose, k=6, code_slots=3)) == 6  # unused code slots go to prose


def test_code_snippet_starts_at_the_best_line():
    text = "[GitHub code] r/s.py (lines 1-4):\nimport os\nimport chromadb\nclient = chromadb.Client()\nx = 1"
    assert code_snippet(text, set(tokenize("chromadb vector store"))).startswith("import chromadb\nclient")


def test_old_databases_get_the_chunk_kind_column(tmp_path):
    path = tmp_path / "old.db"
    conn = sqlite3.connect(path)
    conn.execute(
        "CREATE TABLE chunks (session_id TEXT NOT NULL, id TEXT NOT NULL, doc_id INTEGER NOT NULL, source TEXT NOT "
        "NULL, url TEXT, title TEXT, text TEXT NOT NULL, created_at REAL NOT NULL, PRIMARY KEY (session_id, id))"
    )
    conn.commit()
    conn.close()
    db = Database(path)
    db.add_chunks(
        "s", [{"id": "c1", "doc_id": 1, "source": "GitHub", "url": "", "title": "t", "text": "x", "kind": "code"}]
    )
    assert db.get_chunks("s")[0]["kind"] == "code"
