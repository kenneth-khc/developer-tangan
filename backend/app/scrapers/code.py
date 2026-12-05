"""Pick which files of a repository to read as evidence: the README, dependency/config manifests and a budget of
source files. Pure functions over a git tree listing ({path, type, size}), so GitHub (and later GitLab) can share it.

Code is the proof behind a README's claims. What we skip and why:
- generated, minified, lock and data files: not the developer's work, and noisy for BM25;
- vendored or provided code: dependency folders, git submodules (tree type "commit", never a blob), and nested
  packages with their own manifest in a folder named like an SDK or vendor drop (e.g. a course's llm_sdk/);
- tests are not read but counted, since "has tests" is evidence in itself.
"""

import json
import re
from dataclasses import dataclass, field

SOURCE_EXT = {
    ".py": "Python",
    ".ipynb": "Jupyter Notebook",
    ".js": "JavaScript",
    ".jsx": "JavaScript",
    ".mjs": "JavaScript",
    ".ts": "TypeScript",
    ".tsx": "TypeScript",
    ".go": "Go",
    ".rs": "Rust",
    ".java": "Java",
    ".kt": "Kotlin",
    ".c": "C",
    ".h": "C",
    ".cpp": "C++",
    ".cc": "C++",
    ".hpp": "C++",
    ".cs": "C#",
    ".php": "PHP",
    ".rb": "Ruby",
    ".swift": "Swift",
    ".dart": "Dart",
    ".sql": "SQL",
    ".sh": "Shell",
    ".r": "R",
    ".scala": "Scala",
    ".lua": "Lua",
    ".gd": "GDScript",
    ".vue": "Vue",
    ".svelte": "Svelte",
}
MANIFEST_RE = re.compile(
    r"(^|/)(requirements[^/]*\.txt|pyproject\.toml|setup\.py|setup\.cfg|Pipfile|environment\.ya?ml|package\.json|"
    r"go\.mod|Cargo\.toml|pom\.xml|build\.gradle(\.kts)?|composer\.json|Gemfile|Dockerfile[^/]*|"
    r"docker-compose[^/]*\.ya?ml|compose\.ya?ml|Makefile|CMakeLists\.txt|\.github/workflows/[^/]+\.ya?ml|"
    r"\.gitlab-ci\.yml|serverless\.ya?ml|[^/]*\.tf|k8s/[^/]+\.ya?ml|helm/[^/]+\.ya?ml)$",
    re.I,
)
PACKAGE_MANIFEST_RE = re.compile(r"(^|/)(pyproject\.toml|setup\.py|package\.json|Cargo\.toml|go\.mod)$")
SKIP_DIR_RE = re.compile(
    r"(^|/)(node_modules|\.?venv|virtualenv|env|dist|build|out|target|vendor|vendors|third[_-]?party|external|"
    r"deps|__pycache__|\.git|site-packages|migrations|\.next|\.nuxt|coverage|bin|obj|assets|static|public|"
    r"\.idea|\.vscode|docs?)/",
    re.I,
)
PROVIDED_DIR_RE = re.compile(r"sdk|vendor|third[_-]?party|external|deps|upstream|starter|boilerplate|template", re.I)
GENERATED_RE = re.compile(
    r"(\.min\.(js|css)|\.d\.ts|_pb2(_grpc)?\.py|\.pb\.go|\.generated\.\w+|package-lock\.json|yarn\.lock|"
    r"pnpm-lock\.yaml|poetry\.lock|uv\.lock|Cargo\.lock|\.map)$",
    re.I,
)
TEST_RE = re.compile(r"(^|/)(tests?|__tests__|spec)/|(^|/)test_[^/]+$|_test\.\w+$|\.(test|spec)\.\w+$", re.I)
README_RE = re.compile(r"readme(\.(md|rst|txt|markdown))?", re.I)

MAX_FILE_BYTES = 60_000  # bigger files are usually generated or data
FILE_CHARS = 12_000
SOURCE_CHARS_PER_REPO = 80_000  # retrieval picks the relevant chunks; a bigger budget is cheap
MAX_SOURCE_FILES = 30
MAX_MANIFESTS = 8


@dataclass
class RepoFiles:
    readme: str | None = None
    manifests: list[str] = field(default_factory=list)
    sources: list[str] = field(default_factory=list)
    languages: dict[str, int] = field(default_factory=dict)  # language -> source file count
    tests: int = 0
    skipped_provided: list[str] = field(default_factory=list)


def _provided_roots(paths: list[str]) -> set[str]:
    """Folders that hold their own package manifest and are named like provided/vendored code."""
    roots = set()
    for path in paths:
        if "/" in path and PACKAGE_MANIFEST_RE.search(path):
            folder = path.rsplit("/", 1)[0]
            top = folder.split("/", 1)[0]
            if PROVIDED_DIR_RE.search(folder):
                roots.add(top if PROVIDED_DIR_RE.search(top) else folder)
    return roots


def _source_rank(path: str, size: int) -> tuple:
    """Entry points and core modules first: shallow paths (src/ and app/ count as root), mid-sized files."""
    depth = path.count("/")
    if path.startswith(("src/", "app/", "lib/")) or re.match(r"[^/]+/(src|app)/", path):
        depth -= 1
    name = path.rsplit("/", 1)[-1]
    entry = name.split(".")[0] in {"main", "app", "__main__", "server", "index", "api", "cli"}
    return (depth, not entry, -min(size, 8000))


def select_files(tree: list[dict]) -> RepoFiles:
    blobs = [item for item in tree if item.get("type") == "blob"]
    paths = [item["path"] for item in blobs]
    provided = _provided_roots(paths)
    picked = RepoFiles(skipped_provided=sorted(provided))
    candidates: list[tuple[str, int]] = []
    for item in blobs:
        path, size = item["path"], item.get("size") or 0
        if any(path == root or path.startswith(root + "/") for root in provided):
            continue
        name = path.rsplit("/", 1)[-1]
        if picked.readme is None and "/" not in path and README_RE.fullmatch(name):
            picked.readme = path
            continue
        if MANIFEST_RE.search(path) and not SKIP_DIR_RE.search(path) and size <= MAX_FILE_BYTES:
            if len(picked.manifests) < MAX_MANIFESTS:
                picked.manifests.append(path)
            continue
        if SKIP_DIR_RE.search(path) or GENERATED_RE.search(path):
            continue
        ext = "." + name.rsplit(".", 1)[-1].lower() if "." in name else ""
        language = SOURCE_EXT.get(ext)
        if not language:
            continue
        picked.languages[language] = picked.languages.get(language, 0) + 1
        if TEST_RE.search(path):
            picked.tests += 1
            continue
        if 0 < size <= MAX_FILE_BYTES:
            candidates.append((path, size))
    budget = SOURCE_CHARS_PER_REPO
    for path, size in sorted(candidates, key=lambda c: _source_rank(*c)):
        if len(picked.sources) >= MAX_SOURCE_FILES or budget <= 0:
            break
        picked.sources.append(path)
        budget -= min(size, FILE_CHARS)
    picked.manifests.sort(key=lambda p: (p.count("/"), p))
    return picked


def notebook_code(raw: str) -> str:
    """Code cells of a Jupyter notebook (outputs and markdown dropped)."""
    try:
        cells = json.loads(raw).get("cells", [])
    except (ValueError, AttributeError):
        return ""
    return "\n\n".join("".join(cell.get("source", [])) for cell in cells if cell.get("cell_type") == "code")


def prepare_source(path: str, raw: str) -> str:
    text = notebook_code(raw) if path.lower().endswith(".ipynb") else raw
    return text[:FILE_CHARS].strip()
