from app.rag.bm25 import BM25Index, tokenize
from app.rag.chunker import chunk_document, split_words


def test_tokenize_keeps_tech_terms_and_parts():
    tokens = tokenize("Built with C++, C#, .NET and Node.js; scikit-learn for the model.")
    for term in ("c++", "c#", ".net", "node.js", "node", "js", "scikit-learn", "scikit", "learn", "model"):
        assert term in tokens
    assert "and" not in tokens and "the" not in tokens


def test_bm25_ranks_relevant_and_works_on_tiny_corpus():
    single = BM25Index(["only"], ["FastAPI service in Docker"])
    assert single.search("fastapi docker") == [("only", single.search("fastapi docker")[0][1])]

    index = BM25Index(
        ["web", "ml", "ops"],
        ["React frontend with CSS", "pandas model training notebook with scikit-learn", "docker kubernetes deploy"],
    )
    results = index.search(["pandas", "scikit-learn"])
    assert results[0][0] == "ml"
    assert all(item != "web" for item, _ in results)  # zero-score items are dropped


def test_bm25_empty():
    assert BM25Index([], []).search("python") == []
    assert BM25Index(["a"], ["python"]).search("") == []


def test_chunker_windows_and_ids():
    assert len(split_words("word " * 500)) == 3  # 220-word windows with 40 overlap
    chunks = chunk_document(7, "GitHub", "https://x", "repo", "hello world " * 10, start_index=4)
    assert chunks[0].id == "c4"
    assert chunks[0].text.startswith("[GitHub] repo: hello")
    assert chunk_document(1, "s", "u", "t", "   ", 1) == []
