import io

from pypdf import PdfReader

from app.scrapers.base import Document, ScrapeError, clip


def parse_resume(filename: str, data: bytes) -> Document:
    name = filename.lower()
    if name.endswith(".pdf"):
        try:
            reader = PdfReader(io.BytesIO(data))
            text = "\n".join(page.extract_text() or "" for page in reader.pages)
            links = [uri for page in reader.pages for uri in _link_uris(page) if uri not in text]
            if links:  # hyperlinks hidden behind text ("GitHub", "Demo") are evidence too
                text += "\nLinks: " + " ".join(dict.fromkeys(links))
        except Exception as exc:
            raise ScrapeError(f"could not read the resume PDF: {exc}") from exc
    elif name.endswith((".txt", ".md")):
        text = data.decode("utf-8", errors="ignore")
    else:
        raise ScrapeError("resume must be a PDF or .txt file")
    if len(text.strip()) < 40:
        raise ScrapeError("the resume has no extractable text (is it a scanned image?)")
    return Document(source="Resume", kind="resume", url="", title=filename, text=clip(text, 15000))


def _link_uris(page) -> list[str]:
    uris = []
    for annot in page.get("/Annots") or []:
        try:
            action = annot.get_object().get("/A") or {}
            uri = action.get("/URI")
            if uri:
                uris.append(str(uri))
        except Exception:
            continue
    return uris
