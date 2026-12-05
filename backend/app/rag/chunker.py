"""Split scraped documents into chunks. Prose: overlapping word windows (~300 tokens). Code and config: line
windows that keep newlines, with the line range in the URL. Each chunk is prefixed with its source and title so
BM25 can match on repo, notebook and file names too."""

from dataclasses import dataclass

WINDOW_WORDS = 220
OVERLAP_WORDS = 40
CODE_WINDOW_LINES = 20
CODE_OVERLAP_LINES = 4
CODE_KINDS = {"code", "config"}


@dataclass
class Chunk:
    id: str
    doc_id: int
    source: str
    url: str
    title: str
    text: str
    kind: str = "page"  # the source document's kind: repo (README), code, config, resume, notebook, ...


def split_words(text: str, window: int = WINDOW_WORDS, overlap: int = OVERLAP_WORDS) -> list[str]:
    words = text.split()
    if not words:
        return []
    step = max(1, window - overlap)
    pieces = []
    for start in range(0, len(words), step):
        pieces.append(" ".join(words[start : start + window]))
        if start + window >= len(words):
            break
    return pieces


def chunk_document(
    doc_id: int, source: str, url: str, title: str, text: str, start_index: int, kind: str = "page"
) -> list[Chunk]:
    if kind in CODE_KINDS:
        return chunk_code(doc_id, source, url, title, text, start_index, kind)
    chunks = []
    for offset, piece in enumerate(split_words(text)):
        chunks.append(
            Chunk(
                id=f"c{start_index + offset}",
                doc_id=doc_id,
                source=source,
                url=url,
                title=title,
                text=f"[{source}] {title}: {piece}",
                kind=kind,
            )
        )
    return chunks


def chunk_code(doc_id: int, source: str, url: str, title: str, text: str, start_index: int, kind: str) -> list[Chunk]:
    lines = text.splitlines()
    chunks: list[Chunk] = []
    step = CODE_WINDOW_LINES - CODE_OVERLAP_LINES
    for first in range(0, max(len(lines), 1), step):
        window = lines[first : first + CODE_WINDOW_LINES]
        body = "\n".join(window).strip("\n")
        if body.strip():
            last = first + len(window)
            chunks.append(
                Chunk(
                    id=f"c{start_index + len(chunks)}",
                    doc_id=doc_id,
                    source=source,
                    url=f"{url}#L{first + 1}-L{last}",
                    title=title,
                    text=f"[{source} {kind}] {title} (lines {first + 1}-{last}):\n{body}",
                    kind=kind,
                )
            )
        if first + CODE_WINDOW_LINES >= len(lines):
            break
    return chunks
